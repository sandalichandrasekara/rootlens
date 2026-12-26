package rca

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/ml"
	"github.com/sandalichandrasekara/rootlens/pkg/types"
	"github.com/sirupsen/logrus"
)

type Engine struct {
	config          types.RCAConfig
	MLEnabled       bool                // Enable/disable ML explainers
	ExplainerRouter *ml.ExplainerRouter // Sub-cause explainer router
	Logger          *logrus.Logger      // Logger for ML operations
	RuleWeight      float64             // Weight for rule-based confidence (default 0.6)
	MLWeight        float64             // Weight for ML confidence (default 0.4)
	mlTimeout       time.Duration       // Timeout for ML explainer calls
}

func NewEngine(config types.RCAConfig) *Engine {
	return &Engine{
		config: config,
	}
}

// NewEngineWithML creates an RCA engine with optional ML explainer enhancement.
func NewEngineWithML(rcaCfg types.RCAConfig, mlCfg types.MLConfig, logger *logrus.Logger) *Engine {
	ruleWeight := mlCfg.RuleWeight
	mlWeight := mlCfg.MLWeight
	if ruleWeight <= 0 || mlWeight <= 0 {
		ruleWeight = 0.6
		mlWeight = 0.4
	}
	total := ruleWeight + mlWeight
	if total != 1.0 && total > 0 {
		ruleWeight = ruleWeight / total
		mlWeight = mlWeight / total
	}

	mlTimeout := time.Duration(mlCfg.TimeoutSeconds) * time.Second
	if mlTimeout <= 0 {
		mlTimeout = 5 * time.Second
	}

	e := &Engine{
		config:     rcaCfg,
		Logger:     logger,
		RuleWeight: ruleWeight,
		MLWeight:   mlWeight,
		mlTimeout:  mlTimeout,
	}

	if mlCfg.Enabled {
		explainerClient := ml.NewExplainerClient(mlCfg.ServiceURL, mlTimeout, logger)
		e.ExplainerRouter = ml.NewExplainerRouter(explainerClient, logger)
		e.MLEnabled = true
	}

	return e
}

// scalingWindow bounds which pods belong to the current scale-up. Pods created
// earlier are steady-state replicas; their start-up delays are history and must
// not be attributed to the scaling event being diagnosed.
const scalingWindow = 5 * time.Minute

// Analyze performs root cause analysis on telemetry data
func (e *Engine) Analyze(
	telemetry *types.TelemetryData,
	podMetrics []types.K8sMetrics,
) (*types.DiagnosticResult, error) {

	result := &types.DiagnosticResult{
		DetectedAt:         time.Now(),
		Evidence:           []string{},
		Recommendations:    []string{},
		Metrics:            make(map[string]interface{}),
		ContributingCauses: []types.ContributingCause{},
	}

	now := referenceTime(telemetry)
	scaling := scalingPods(podMetrics, now)
	scalingInProgress := telemetry.KEDAMetrics.DesiredReplicas >
		telemetry.KEDAMetrics.CurrentReplicas
	queueBreached := !telemetry.QueueBreachTime.IsZero()

	// Scale-from-zero has no pods yet; a queue breach with scaling pending is
	// still diagnosable (the delay is metric propagation).
	if len(podMetrics) == 0 && !(queueBreached && scalingInProgress) {
		result.RootCause = types.Unknown
		result.Confidence = 0.0
		result.Evidence = append(result.Evidence, "No consumer pods found")
		return result, nil
	}

	if !scalingInProgress && len(scaling) == 0 {
		result.RootCause = types.Unknown
		result.Confidence = 0.0
		result.Evidence = append(result.Evidence, "No recent scaling event detected")
		return result, nil
	}

	if telemetry.RabbitMQMetrics.MessageCount == 0 && len(scaling) == 0 {
		result.RootCause = types.Unknown
		result.Confidence = 0.0
		result.Evidence = append(
			result.Evidence,
			"No message backlog or recent scaling activity detected",
		)
		return result, nil
	}

	coldStartDelay := e.detectColdStart(scaling, now)
	schedulingDelay := e.detectSchedulingDelay(scaling, now)
	metricLag := e.detectMetricLag(telemetry, podMetrics)

	result = e.classifyRootCause(
		coldStartDelay,
		schedulingDelay,
		metricLag,
		telemetry,
		podMetrics,
	)
	if !queueBreached {
		result.Evidence = append(result.Evidence,
			"Metric propagation lag not measured: no queue threshold breach was observed")
	}

	return result, nil
}

// referenceTime is the "now" for in-progress delays: the telemetry timestamp,
// so an analysis is reproducible from its inputs.
func referenceTime(telemetry *types.TelemetryData) time.Time {
	if telemetry != nil && !telemetry.Timestamp.IsZero() {
		return telemetry.Timestamp
	}
	return time.Now()
}

// scalingPods returns the pods that belong to the current scale-up: created
// within scalingWindow, or not yet ready.
func scalingPods(podMetrics []types.K8sMetrics, now time.Time) []types.K8sMetrics {
	var out []types.K8sMetrics
	for _, pod := range podMetrics {
		start := pod.CreatedTime
		if start == nil {
			start = pod.ScheduledTime
		}
		recent := start != nil && now.Sub(*start) <= scalingWindow
		if recent || pod.ReadyTime == nil {
			out = append(out, pod)
		}
	}
	return out
}

// detectColdStart returns the largest time from scheduling to ready across the
// pods: image pull, init containers, container creation and readiness probes.
// A scheduled pod that is not ready yet counts up to now.
//
// Earlier versions measured ReadyTime - ContainerStartTime, which only covers
// the readiness phase and pushed image-pull time into the scheduling bucket.
func (e *Engine) detectColdStart(podMetrics []types.K8sMetrics, now time.Time) time.Duration {
	var maxColdStart time.Duration
	for i := range podMetrics {
		if d := coldStartOf(&podMetrics[i], now); d > maxColdStart {
			maxColdStart = d
		}
	}
	return maxColdStart
}

// detectSchedulingDelay returns the largest time a pod waited to be placed on a
// node (creation to PodScheduled=True). A pod still Pending counts up to now.
//
// Earlier versions measured ContainerStartTime - ScheduledTime, which is image
// pull and container creation, and ignored Pending pods entirely.
func (e *Engine) detectSchedulingDelay(podMetrics []types.K8sMetrics, now time.Time) time.Duration {
	var maxSchedulingDelay time.Duration
	for i := range podMetrics {
		if d := schedulingDelayOf(&podMetrics[i], now); d > maxSchedulingDelay {
			maxSchedulingDelay = d
		}
	}
	return maxSchedulingDelay
}

func coldStartOf(pod *types.K8sMetrics, now time.Time) time.Duration {
	if pod.ScheduledTime == nil {
		return 0
	}
	end := now
	if pod.ReadyTime != nil {
		end = *pod.ReadyTime
	}
	return nonNegative(end.Sub(*pod.ScheduledTime))
}

func schedulingDelayOf(pod *types.K8sMetrics, now time.Time) time.Duration {
	if pod.CreatedTime == nil {
		return 0
	}
	end := now
	if pod.ScheduledTime != nil {
		end = *pod.ScheduledTime
	}
	return nonNegative(end.Sub(*pod.CreatedTime))
}

func nonNegative(d time.Duration) time.Duration {
	if d < 0 {
		return 0
	}
	return d
}

// slowestPod returns the pod with the largest delay for the given measure, so
// the ML explainer looks at the pod that caused the delay rather than
// whichever pod happens to be listed first.
func slowestPod(podMetrics []types.K8sMetrics, delay func(*types.K8sMetrics) time.Duration) *types.K8sMetrics {
	var best *types.K8sMetrics
	var bestDelay time.Duration = -1
	for i := range podMetrics {
		if d := delay(&podMetrics[i]); d > bestDelay {
			best, bestDelay = &podMetrics[i], d
		}
	}
	return best
}

// detectMetricLag measures the time from the queue crossing the KEDA trigger
// threshold to the creation of the first pod in response. If no pod has been
// created since the breach and scaling is still pending, it counts up to now.
//
// Earlier versions used now - ScaledObject.status.lastActiveTime. KEDA updates
// lastActiveTime on every polling cycle while the trigger is active, so that
// value is time since the last poll, not propagation lag; and the fallback
// (earliest pod scheduled time) grew without bound and made
// METRIC_PROPAGATION_LAG win whenever old pods existed.
func (e *Engine) detectMetricLag(telemetry *types.TelemetryData, podMetrics []types.K8sMetrics) time.Duration {
	breach := telemetry.QueueBreachTime
	if breach.IsZero() {
		return 0
	}

	var firstResponse *time.Time
	for i := range podMetrics {
		created := podMetrics[i].CreatedTime
		if created == nil || created.Before(breach) {
			continue
		}
		if firstResponse == nil || created.Before(*firstResponse) {
			firstResponse = created
		}
	}
	if firstResponse != nil {
		return nonNegative(firstResponse.Sub(breach))
	}
	if telemetry.KEDAMetrics.DesiredReplicas > telemetry.KEDAMetrics.CurrentReplicas ||
		len(podMetrics) == 0 {
		return nonNegative(referenceTime(telemetry).Sub(breach))
	}
	// Enough replicas were already running; no scale-up was needed.
	return 0
}

// classifyRootCause classifies by dominant delay and tracks all contributing causes
func (e *Engine) classifyRootCause(
	coldStart,
	scheduling,
	metricLag time.Duration,
	telemetry *types.TelemetryData,
	podMetrics []types.K8sMetrics,
) *types.DiagnosticResult {

	result := &types.DiagnosticResult{
		DetectedAt:         time.Now(),
		Evidence:           []string{},
		Recommendations:    []string{},
		Metrics:            make(map[string]interface{}),
		ContributingCauses: []types.ContributingCause{},
	}

	coldStartThreshold :=
		time.Duration(e.config.ColdStartThresholdSeconds) * time.Second
	schedulingThreshold :=
		time.Duration(e.config.SchedulingThresholdSeconds) * time.Second
	metricLagThreshold :=
		time.Duration(e.config.MetricLagThresholdSeconds) * time.Second

	result.Metrics["cold_start_delay_seconds"] = coldStart.Seconds()
	result.Metrics["scheduling_delay_seconds"] = scheduling.Seconds()
	result.Metrics["metric_lag_seconds"] = metricLag.Seconds()
	result.Metrics["queue_depth"] = telemetry.RabbitMQMetrics.MessageCount
	result.Metrics["desired_replicas"] = telemetry.KEDAMetrics.DesiredReplicas
	result.Metrics["current_replicas"] = telemetry.KEDAMetrics.CurrentReplicas

	minDelay := 100 * time.Millisecond
	if coldStart < minDelay && scheduling < minDelay && metricLag < minDelay {
		result.RootCause = types.Unknown
		result.Confidence = 0.3
		result.Evidence = append(
			result.Evidence,
			"No significant delays detected - system performing optimally",
		)
		return result
	}

	if coldStart >= scheduling && coldStart >= metricLag {
		result.RootCause = types.ColdStart
		if coldStart >= coldStartThreshold {
			result.Confidence = 0.85
		} else {
			result.Confidence = 0.70
		}
		result.Evidence = append(
			result.Evidence,
			fmt.Sprintf("Pod cold start is dominant delay: %.2fs", coldStart.Seconds()),
		)
		result.Recommendations = append(
			result.Recommendations,
			"Consider pod pre-warming or reducing container image size",
		)

	} else if scheduling >= coldStart && scheduling >= metricLag {
		result.RootCause = types.SchedulingDelay
		if scheduling >= schedulingThreshold {
			result.Confidence = 0.80
		} else {
			result.Confidence = 0.65
		}
		result.Evidence = append(
			result.Evidence,
			fmt.Sprintf("Pod scheduling is dominant delay: %.2fs", scheduling.Seconds()),
		)
		result.Recommendations = append(
			result.Recommendations,
			"Check cluster resource availability",
		)

	} else {
		result.RootCause = types.MetricPropagationLag
		if metricLag >= metricLagThreshold {
			result.Confidence = 0.75
		} else {
			result.Confidence = 0.60
		}
		result.Evidence = append(
			result.Evidence,
			fmt.Sprintf("Metric propagation is dominant delay: %.2fs", metricLag.Seconds()),
		)
		result.Recommendations = append(
			result.Recommendations,
			"Reduce KEDA polling interval",
		)
	}

	totalDelay := coldStart + scheduling + metricLag
	if totalDelay > 0 {
		if coldStart >= minDelay {
			result.ContributingCauses = append(result.ContributingCauses,
				types.ContributingCause{
					Type:         types.ColdStart,
					DelaySeconds: coldStart.Seconds(),
					Contribution: (coldStart.Seconds() / totalDelay.Seconds()) * 100,
					Evidence:     fmt.Sprintf("Container initialization: %.2fs", coldStart.Seconds()),
				},
			)
		}

		if scheduling >= minDelay {
			result.ContributingCauses = append(result.ContributingCauses,
				types.ContributingCause{
					Type:         types.SchedulingDelay,
					DelaySeconds: scheduling.Seconds(),
					Contribution: (scheduling.Seconds() / totalDelay.Seconds()) * 100,
					Evidence:     fmt.Sprintf("Pod scheduling: %.2fs", scheduling.Seconds()),
				},
			)
		}

		if metricLag >= minDelay {
			result.ContributingCauses = append(result.ContributingCauses,
				types.ContributingCause{
					Type:         types.MetricPropagationLag,
					DelaySeconds: metricLag.Seconds(),
					Contribution: (metricLag.Seconds() / totalDelay.Seconds()) * 100,
					Evidence:     fmt.Sprintf("KEDA metric propagation: %.2fs", metricLag.Seconds()),
				},
			)
		}
	}

	return result
}

// AnalyzeWithML performs RCA analysis and enhances it with ML sub-cause explanations
func (e *Engine) AnalyzeWithML(ctx context.Context, telemetry *types.TelemetryData, podMetrics []types.K8sMetrics) *types.EnhancedRCAResult {
	ruleResult, err := e.Analyze(telemetry, podMetrics)
	if err != nil && e.Logger != nil {
		e.Logger.Warnf("Rule-based Analyze returned an error: %v", err)
	}

	result := &types.EnhancedRCAResult{
		RootCause:           string(ruleResult.RootCause),
		RuleBasedConfidence: ruleResult.Confidence,
		FinalConfidence:     ruleResult.Confidence,
		RuleWeight:          e.RuleWeight,
		MLWeight:            e.MLWeight,
		Evidence:            ruleResult.Evidence,
		Recommendations:     ruleResult.Recommendations,
		ContributingCauses:  ruleResult.ContributingCauses,
		Delays:              e.delayBreakdown(ruleResult),
		Timestamp:           time.Now().Format(time.RFC3339),
		DetectedAt:          ruleResult.DetectedAt.Format(time.RFC3339),
	}

	if result.RootCause == string(types.Unknown) {
		result.MethodAgreement = "no_scaling_detected"
		return result
	}
	if !e.MLEnabled || e.ExplainerRouter == nil {
		result.MethodAgreement = "ml_disabled"
		return result
	}

	e.addSubCauseExplanation(ctx, result, ruleResult.RootCause, telemetry, podMetrics)

	// The explainer answered if it returned a probability, whether or not that
	// probability cleared the 0.5 "undetermined" cut-off. Combining in both
	// cases keeps the final score monotonic in the ML confidence: previously a
	// 0.41 ML result was dropped (final = rule = 0.85) while a 0.71 result
	// lowered the final score to 0.76.
	mlResponded := result.SubCauseConfidence > 0 &&
		result.SubCause != "" &&
		result.SubCause != "ml_unavailable"

	if mlResponded {
		result.MLConfidence = result.SubCauseConfidence
		combined := (result.RuleBasedConfidence * e.RuleWeight) + (result.MLConfidence * e.MLWeight)
		result.FinalConfidence = math.Max(0, math.Min(1, combined))
	}

	switch {
	case mlResponded && result.SubCause != "undetermined":
		result.MethodAgreement = "explainer_success"
	case mlResponded:
		// ML answered but below the confidence cut-off
		result.MethodAgreement = "explainer_fallback"
	default:
		// ML service unreachable or failed: rule-based result only
		result.MethodAgreement = "ml_unavailable"
	}

	if e.Logger != nil {
		e.Logger.Debugf("RCA enhanced: root_cause=%s (rule_conf: %.2f, ml_conf: %.2f, final: %.2f), sub_cause=%s",
			result.RootCause, result.RuleBasedConfidence, result.MLConfidence, result.FinalConfidence,
			result.SubCause)
	}

	return result
}

func (e *Engine) delayBreakdown(r *types.DiagnosticResult) *types.DelayBreakdown {
	get := func(k string) float64 {
		v, _ := r.Metrics[k].(float64)
		return v
	}
	return &types.DelayBreakdown{
		ColdStartSeconds:           get("cold_start_delay_seconds"),
		SchedulingSeconds:          get("scheduling_delay_seconds"),
		MetricLagSeconds:           get("metric_lag_seconds"),
		ColdStartThresholdSeconds:  float64(e.config.ColdStartThresholdSeconds),
		SchedulingThresholdSeconds: float64(e.config.SchedulingThresholdSeconds),
		MetricLagThresholdSeconds:  float64(e.config.MetricLagThresholdSeconds),
	}
}

// addSubCauseExplanation calls the appropriate explainer and adds sub-cause to result
func (e *Engine) addSubCauseExplanation(
	ctx context.Context,
	result *types.EnhancedRCAResult,
	rootCause types.RootCauseType,
	telemetry *types.TelemetryData,
	podMetrics []types.K8sMetrics,
) {
	if e.ExplainerRouter == nil || rootCause == types.Unknown {
		return
	}

	var explainerMetrics map[string]interface{}
	now := referenceTime(telemetry)

	switch rootCause {
	case types.ColdStart:
		pods := scalingPods(podMetrics, now)
		if pod := slowestPod(pods, func(p *types.K8sMetrics) time.Duration { return coldStartOf(p, now) }); pod != nil {
			explainerMetrics = ml.PrepareMetricsForColdStart(pod, now)
		}
	case types.SchedulingDelay:
		pods := scalingPods(podMetrics, now)
		if pod := slowestPod(pods, func(p *types.K8sMetrics) time.Duration { return schedulingDelayOf(p, now) }); pod != nil {
			explainerMetrics = ml.PrepareMetricsForScheduling(pod, telemetry)
		}
	case types.MetricPropagationLag:
		metricLag := e.detectMetricLag(telemetry, podMetrics)
		explainerMetrics = ml.PrepareMetricsForMetricPropagation(telemetry, metricLag.Seconds())
	default:
		return
	}

	if explainerMetrics == nil {
		return
	}

	explainerCtx, cancel := context.WithTimeout(ctx, e.mlTimeout)
	defer cancel()

	subCauseResult := e.ExplainerRouter.ExplainWithFallback(explainerCtx, rootCause, explainerMetrics)
	if subCauseResult == nil {
		if e.Logger != nil {
			e.Logger.Warnf("ML explainer returned nil for root cause %s — no sub-cause will be reported", rootCause)
		}
		return
	}

	result.SubCause = subCauseResult.SubCause
	result.SubCauseConfidence = subCauseResult.Confidence
	result.SubCauseProbabilities = subCauseResult.Probabilities
	result.SubCauseRecommendations = subCauseResult.Recommendations
	result.SubCauseModelQuality = subCauseResult.ModelQuality

	if subCauseResult.Success {
		result.SubCauseExplanation = &subCauseResult.Explanation
	}

	if e.Logger != nil {
		e.Logger.Debugf("Sub-cause identified: %s (confidence: %.2f) for root cause %s",
			subCauseResult.SubCause, subCauseResult.Confidence, rootCause)
	}
}
