package ml

import (
	"time"

	"context"
	"fmt"

	"github.com/sandalichandrasekara/rootlens/pkg/types"
	"github.com/sirupsen/logrus"
)

// ExplainerRouter routes RCA results to the appropriate sub-cause explainer
type ExplainerRouter struct {
	Client *ExplainerClient
	Logger *logrus.Logger
}

// NewExplainerRouter creates a new explainer router
func NewExplainerRouter(client *ExplainerClient, logger *logrus.Logger) *ExplainerRouter {
	return &ExplainerRouter{
		Client: client,
		Logger: logger,
	}
}

// Explain routes to the appropriate explainer based on root cause category
func (r *ExplainerRouter) Explain(ctx context.Context, rootCause types.RootCauseType, metrics map[string]interface{}) (*SubCauseResult, error) {
	switch rootCause {
	case types.ColdStart:
		r.Logger.Debug("Routing to Cold Start explainer")
		return r.Client.ExplainColdStart(ctx, metrics)

	case types.SchedulingDelay:
		r.Logger.Debug("Routing to Scheduling explainer")
		return r.Client.ExplainScheduling(ctx, metrics)

	case types.MetricPropagationLag:
		r.Logger.Debug("Routing to Metric Propagation explainer")
		return r.Client.ExplainMetricPropagation(ctx, metrics)

	case types.Unknown:
		r.Logger.Debug("Root cause is UNKNOWN - no explainer available")
		return nil, nil // No explanation for unknown root cause

	default:
		r.Logger.Warnf("Unknown root cause type: %s", rootCause)
		return nil, fmt.Errorf("no explainer for root cause: %s", rootCause)
	}
}

// ExplainWithFallback attempts explanation with graceful fallback.
// Returns SubCause "ml_unavailable" when the ML service cannot be reached,
// and "undetermined" when the service responds but confidence is too low (<0.5).
func (r *ExplainerRouter) ExplainWithFallback(ctx context.Context, rootCause types.RootCauseType, metrics map[string]interface{}) *SubCauseResult {
	if rootCause == types.Unknown {
		return nil
	}

	result, err := r.Explain(ctx, rootCause, metrics)
	if err != nil {
		// ML service unreachable or returned an error — caller will set "ml_unavailable"
		r.Logger.Warnf("Explainer failed for %s: %v", rootCause, err)
		return &SubCauseResult{
			Success:    false,
			SubCause:   "ml_unavailable",
			Confidence: 0,
			Error:      err.Error(),
		}
	}

	// Check confidence threshold - if too low, mark as undetermined
	if result != nil && result.Confidence < 0.5 {
		r.Logger.Infof("Low confidence (%.2f) for %s sub-cause, marking as undetermined", result.Confidence, rootCause)
		result.SubCause = "undetermined"
	}

	return result
}

// PrepareMetricsForColdStart converts K8sMetrics to the format expected by the
// cold start explainer. Timing fields use the same definitions as the training
// data (data-collection/run_cold_start_subcause_experiments.py): durations are
// measured from pod creation.
//
// now is the reference time for a pod that is not ready yet: its durations are
// measured up to now instead of being reported as zero.
func PrepareMetricsForColdStart(k8sMetrics *types.K8sMetrics, now time.Time) map[string]interface{} {
	metrics := make(map[string]interface{})

	metrics["image_pull_duration_seconds"] = k8sMetrics.ImagePullDuration.Seconds()
	metrics["image_pull_errors"] = float64(k8sMetrics.ImagePullErrors)

	metrics["init_container_duration_seconds"] = k8sMetrics.InitContainerDuration.Seconds()
	metrics["init_container_count"] = float64(k8sMetrics.InitContainerCount)
	metrics["readiness_probe_failures"] = float64(k8sMetrics.ReadinessProbeFailures)

	start := k8sMetrics.CreatedTime
	if start == nil {
		start = k8sMetrics.ScheduledTime // older callers without creation time
	}
	metrics["container_create_duration_seconds"] = secondsBetween(start, orNow(k8sMetrics.ContainerStartTime, now))
	metrics["total_cold_start_seconds"] = secondsBetween(start, orNow(k8sMetrics.ReadyTime, now))

	metrics["is_first_pull_on_node"] = boolToFloat(k8sMetrics.ImagePulled)
	// Kubernetes defaults for probes; 100MB matches the extractor's default when no Pulled event reported a size.
	metrics["image_size_estimate_mb"] = 100.0
	if k8sMetrics.ImageSizeBytes > 0 {
		metrics["image_size_estimate_mb"] = float64(k8sMetrics.ImageSizeBytes) / (1024 * 1024)
	}
	metrics["readiness_probe_period_seconds"] = orDefault(float64(k8sMetrics.ReadinessProbePeriodSeconds), 10)
	metrics["readiness_probe_timeout_seconds"] = orDefault(float64(k8sMetrics.ReadinessProbeTimeoutSeconds), 1)

	return metrics
}

// PrepareMetricsForScheduling converts K8sMetrics to the format expected by the scheduling explainer
func PrepareMetricsForScheduling(k8sMetrics *types.K8sMetrics, telemetry *types.TelemetryData) map[string]interface{} {
	metrics := make(map[string]interface{})

	// Scheduling delay is creation -> PodScheduled. For a pod that is still
	// Pending, measure up to the telemetry timestamp.
	end := k8sMetrics.ScheduledTime
	if end == nil && telemetry != nil && !telemetry.Timestamp.IsZero() {
		t := telemetry.Timestamp
		end = &t
	}
	metrics["scheduling_duration_seconds"] = secondsBetween(k8sMetrics.CreatedTime, end)
	metrics["scheduling_attempts"] = orDefault(float64(k8sMetrics.SchedulingAttempts), 1)
	metrics["has_node_selector"] = boolToFloat(k8sMetrics.HasNodeSelector)
	metrics["has_node_affinity"] = boolToFloat(k8sMetrics.HasNodeAffinity)
	metrics["has_tolerations"] = boolToFloat(k8sMetrics.HasTolerations)
	metrics["pod_priority"] = float64(k8sMetrics.Priority)
	metrics["cpu_request_millicores"] = k8sMetrics.CPURequestMillicores
	metrics["memory_request_mb"] = k8sMetrics.MemoryRequestMB
	// Cluster-level capacity is not collected (it needs node list RBAC). These
	// features were constant in the training data, so the model does not use them.
	metrics["node_count_in_cluster"] = 1.0
	metrics["available_cpu_millicores"] = 10000.0

	return metrics
}

func secondsBetween(from, to *time.Time) float64 {
	if from == nil || to == nil {
		return 0
	}
	if d := to.Sub(*from).Seconds(); d > 0 {
		return d
	}
	return 0
}

func orNow(t *time.Time, now time.Time) *time.Time {
	if t != nil {
		return t
	}
	return &now
}

func boolToFloat(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

func orDefault(v, def float64) float64 {
	if v == 0 {
		return def
	}
	return v
}

// PrepareMetricsForMetricPropagation converts telemetry to format expected by metric propagation explainer
func PrepareMetricsForMetricPropagation(telemetry *types.TelemetryData, metricLagSeconds float64) map[string]interface{} {
	metrics := make(map[string]interface{})

	metrics["metric_lag_seconds"] = metricLagSeconds

	if telemetry.KEDAMetrics.KEDAConfig != nil {
		metrics["keda_polling_interval_seconds"] = float64(telemetry.KEDAMetrics.KEDAConfig.PollingInterval)
		metrics["keda_cooldown_period_seconds"] = float64(telemetry.KEDAMetrics.KEDAConfig.CooldownPeriod)
		metrics["trigger_threshold"] = float64(telemetry.KEDAMetrics.KEDAConfig.TriggerThreshold)
	} else {
		metrics["keda_polling_interval_seconds"] = 30.0
		metrics["keda_cooldown_period_seconds"] = 300.0
		metrics["trigger_threshold"] = 100.0
	}

	metrics["current_replicas"] = float64(telemetry.KEDAMetrics.CurrentReplicas)
	metrics["desired_replicas"] = float64(telemetry.KEDAMetrics.DesiredReplicas)
	metrics["queue_depth_at_lag"] = float64(telemetry.RabbitMQMetrics.MessageCount)

	if !telemetry.KEDAMetrics.LastScalingEvent.IsZero() {
		metrics["time_since_last_scale_seconds"] = telemetry.Timestamp.Sub(telemetry.KEDAMetrics.LastScalingEvent).Seconds()
	} else {
		metrics["time_since_last_scale_seconds"] = 0.0
	}

	metrics["hpa_sync_period_seconds"] = 15.0

	return metrics
}
