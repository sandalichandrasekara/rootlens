package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/collector"
	"github.com/sandalichandrasekara/rootlens/pkg/config"
	"github.com/sandalichandrasekara/rootlens/pkg/metrics"
	"github.com/sandalichandrasekara/rootlens/pkg/rca"
	"github.com/sandalichandrasekara/rootlens/pkg/storage"
	"github.com/sandalichandrasekara/rootlens/pkg/types"
	"github.com/sandalichandrasekara/rootlens/pkg/workload"
	"github.com/sirupsen/logrus"
)

// Operating modes reported by /api/health.
const (
	ModeLive = "live" // RabbitMQ and Kubernetes are both reachable
	ModeDemo = "demo" // no cluster: RCA runs on clearly labelled simulated timings
)

// breachMaxAge is how long after the queue drains a breach still counts as the
// start of the scale-up being diagnosed.
const breachMaxAge = 5 * time.Minute

// Server holds API dependencies
type Server struct {
	store             *storage.Store
	rabbitMQCollector *collector.RabbitMQCollector
	k8sCollector      *collector.K8sCollector
	kedaCollector     *collector.KEDACollector
	rcaEngine         *rca.Engine
	workloadGen       *workload.Generator
	logger            *logrus.Logger
	podLabelSelector  string // label selector for consumer pods (env: POD_LABEL_SELECTOR)
	scaledObjectName  string // KEDA ScaledObject name (env: KEDA_SCALED_OBJECT_NAME)

	breach       *rca.BreachTracker
	pollInterval time.Duration
	httpClient   *http.Client
	mlURL        string
	mlEnabled    bool
	demoCounter  atomic.Uint64

	thresholdMu        sync.Mutex
	queueThreshold     int
	thresholdFetchedAt time.Time
}

// NewServer creates a new API server
func NewServer(store *storage.Store, cfg types.Config) (*Server, error) {
	logger := logrus.New()

	mgmtPort := 15672
	if cfg.RabbitMQ.TLS {
		mgmtPort = 443
	}
	rabbitMQCollector := collector.NewRabbitMQCollector(
		cfg.RabbitMQ.Host,
		mgmtPort,
		cfg.RabbitMQ.Username,
		cfg.RabbitMQ.Password,
		cfg.RabbitMQ.QueueName,
		cfg.RabbitMQ.VHost,
		cfg.RabbitMQ.TLS,
	)

	namespace := envOr("K8S_NAMESPACE", "default")

	kedaCollector, err := collector.NewKEDACollector("", namespace)
	if err != nil {
		LogWarn("KEDA collector initialization", fmt.Sprintf("not available: %v", err))
		kedaCollector = nil
	}

	k8sCollector, err := collector.NewK8sCollector("", namespace)
	if err != nil {
		LogWarn("K8s collector initialization", fmt.Sprintf("not available, RCA will run in demo mode: %v", err))
		k8sCollector = nil
	}

	rcaEngine := rca.NewEngineWithML(cfg.RCA, cfg.ML, logger)
	if rcaEngine.MLEnabled && rcaEngine.ExplainerRouter != nil {
		waitForMLService(rcaEngine, logger)
	}

	workloadGen, err := workload.NewGenerator(
		cfg.RabbitMQ.Host,
		cfg.RabbitMQ.Port,
		cfg.RabbitMQ.Username,
		cfg.RabbitMQ.Password,
		cfg.RabbitMQ.QueueName,
		cfg.RabbitMQ.VHost,
		cfg.RabbitMQ.TLS,
	)
	if err != nil {
		LogWarn("Workload generator initialization", fmt.Sprintf("RabbitMQ not available, workloads will be simulated: %v", err))
		workloadGen = nil
	}

	return &Server{
		store:             store,
		rabbitMQCollector: rabbitMQCollector,
		k8sCollector:      k8sCollector,
		kedaCollector:     kedaCollector,
		rcaEngine:         rcaEngine,
		workloadGen:       workloadGen,
		logger:            logger,
		podLabelSelector:  envOr("POD_LABEL_SELECTOR", "app=consumer"),
		scaledObjectName:  envOr("KEDA_SCALED_OBJECT_NAME", "rabbitmq-consumer-scaler"),
		breach:            rca.NewBreachTracker(),
		pollInterval:      time.Duration(config.QueuePollIntervalSeconds()) * time.Second,
		httpClient:        &http.Client{Timeout: 1500 * time.Millisecond},
		mlURL:             strings.TrimRight(cfg.ML.ServiceURL, "/"),
		mlEnabled:         cfg.ML.Enabled,
		queueThreshold:    config.DefaultQueueThreshold(),
	}, nil
}

// Start runs background work until ctx is cancelled: it samples the queue depth
// so the start of each scale-up (the threshold breach) is known when RCA runs.
func (s *Server) Start(ctx context.Context) {
	if s.pollInterval <= 0 {
		return
	}
	go func() {
		ticker := time.NewTicker(s.pollInterval)
		defer ticker.Stop()
		for {
			s.sampleQueue()
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

var errNoRabbitMQ = errors.New("RabbitMQ collector not configured")

// collectQueue reads queue metrics, or returns an error if RabbitMQ is not
// configured or not reachable.
func (s *Server) collectQueue() (*types.RabbitMQMetrics, error) {
	if s.rabbitMQCollector == nil {
		return nil, errNoRabbitMQ
	}
	return s.rabbitMQCollector.Collect()
}

func (s *Server) sampleQueue() {
	m, err := s.collectQueue()
	if err != nil {
		return // demo mode: breaches are recorded by the workload handlers
	}
	s.breach.Observe(m.MessageCount, s.threshold(), time.Now())
	metrics.UpdateQueueMetrics(m.MessageCount, m.ConsumerCount)
}

// threshold returns the KEDA trigger threshold (messages per replica), read
// from the ScaledObject and cached for a minute, or the configured default.
func (s *Server) threshold() int {
	s.thresholdMu.Lock()
	defer s.thresholdMu.Unlock()
	if s.kedaCollector != nil && time.Since(s.thresholdFetchedAt) > time.Minute {
		s.thresholdFetchedAt = time.Now()
		if k, err := s.kedaCollector.Collect(s.scaledObjectName); err == nil &&
			k.KEDAConfig != nil && k.KEDAConfig.TriggerThreshold > 0 {
			s.queueThreshold = k.KEDAConfig.TriggerThreshold
		}
	}
	return s.queueThreshold
}

// waitForMLService polls the ML health endpoint until it reports ready or the
// timeout (30 s) is exceeded. This prevents the first RCA call from returning
// "ml_unavailable" because the Python service is still loading models.
func waitForMLService(engine *rca.Engine, logger *logrus.Logger) {
	const maxWait = 30 * time.Second
	const pollInterval = 1 * time.Second

	serviceURL := engine.ExplainerRouter.Client.ServiceURL
	logger.Infof("Waiting for ML service at %s to be ready...", serviceURL)

	client := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(maxWait)
	for time.Now().Before(deadline) {
		resp, err := client.Get(serviceURL + "/health")
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				logger.Info("ML service is ready")
				return
			}
			logger.Debugf("ML service not ready yet (status %d), retrying...", resp.StatusCode)
		} else {
			logger.Debugf("ML service not reachable yet: %v, retrying...", err)
		}
		time.Sleep(pollInterval)
	}
	logger.Warn("ML service did not become ready within timeout — will use graceful fallback")
}

// HandleGetMetrics returns current system metrics
func (s *Server) HandleGetMetrics(w http.ResponseWriter, r *http.Request) {
	rabbitMetrics, err := s.collectQueue()
	if err != nil {
		// Demo mode: report the simulated state as of this read. The stored
		// snapshot keeps the time it was last changed, which is not "now".
		current := storage.MetricsSnapshot{
			DataSource:            types.DataSourceSimulated,
			DesiredReplicasSource: "estimate",
			QueueThreshold:        s.threshold(),
		}
		if stored := s.store.GetMetrics(); stored != nil {
			current = *stored
		}
		current.Timestamp = time.Now()
		writeJSON(w, http.StatusOK, current)
		return
	}

	threshold := s.threshold()
	s.breach.Observe(rabbitMetrics.MessageCount, threshold, time.Now())

	snapshot := &storage.MetricsSnapshot{
		Timestamp:             rabbitMetrics.Timestamp,
		QueueDepth:            rabbitMetrics.MessageCount,
		ConsumerCount:         rabbitMetrics.ConsumerCount,
		MessageRate:           rabbitMetrics.MessageRate,
		DesiredReplicas:       calculateDesiredReplicas(rabbitMetrics.MessageCount, threshold),
		DesiredReplicasSource: "estimate",
		DataSource:            types.DataSourceSimulated,
		QueueThreshold:        threshold,
	}

	if s.k8sCollector != nil {
		pods, err := s.k8sCollector.CollectPodMetrics(s.podLabelSelector)
		if err != nil {
			LogWarn("collect pod metrics", fmt.Sprintf("K8s unavailable: %v", err))
		} else {
			snapshot.DataSource = types.DataSourceLive
			snapshot.PodCount = len(pods)
			snapshot.ReadyPodCount = countReady(pods)
		}
	}
	if s.kedaCollector != nil {
		if k, err := s.kedaCollector.Collect(s.scaledObjectName); err == nil {
			snapshot.DesiredReplicas = k.DesiredReplicas
			snapshot.DesiredReplicasSource = "keda"
			metrics.UpdateKEDAMetrics(k.DesiredReplicas, k.CurrentReplicas)
		}
	}

	s.store.UpdateMetrics(snapshot)
	metrics.UpdateQueueMetrics(rabbitMetrics.MessageCount, rabbitMetrics.ConsumerCount)
	writeJSON(w, http.StatusOK, snapshot)
}

// HandleGetLatestRCA returns the most recent RCA result
func (s *Server) HandleGetLatestRCA(w http.ResponseWriter, r *http.Request) {
	result := s.store.GetLatestRCA()
	if result == nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "no RCA results available", nil)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

// HandleGetRCAHistory returns all RCA results, oldest first
func (s *Server) HandleGetRCAHistory(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.store.GetRCAHistory())
}

// HandleClearRCAHistory deletes all stored RCA results
func (s *Server) HandleClearRCAHistory(w http.ResponseWriter, r *http.Request) {
	s.store.ClearRCAHistory()
	writeJSON(w, http.StatusOK, map[string]string{"status": "cleared"})
}

// HandleGetRCAStats returns RCA statistics
func (s *Server) HandleGetRCAStats(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.store.GetRCAStats())
}

// HandleRunRCA collects live telemetry and runs the hybrid analysis. Without a
// cluster connection it runs on a simulated scale-up and marks the result
// data_source="simulated".
func (s *Server) HandleRunRCA(w http.ResponseWriter, r *http.Request) {
	rabbitMetrics, rabbitErr := s.collectQueue()

	if s.k8sCollector == nil || rabbitErr != nil {
		s.runSimulatedRCA(w, r, rabbitMetrics)
		return
	}

	podMetrics, err := s.k8sCollector.CollectPodMetrics(s.podLabelSelector)
	if err != nil {
		WriteError(w, http.StatusServiceUnavailable, "K8S_UNAVAILABLE",
			"Could not read consumer pods from Kubernetes", map[string]interface{}{"error": err.Error()})
		return
	}

	threshold := s.threshold()
	now := time.Now()
	s.breach.Observe(rabbitMetrics.MessageCount, threshold, now)

	kedaMetrics := s.collectKEDA(podMetrics, rabbitMetrics.MessageCount, threshold)
	telemetry := &types.TelemetryData{
		Timestamp:       now,
		RabbitMQMetrics: *rabbitMetrics,
		KEDAMetrics:     *kedaMetrics,
		QueueBreachTime: s.breach.BreachTime(now, breachMaxAge),
	}

	metrics.UpdateQueueMetrics(rabbitMetrics.MessageCount, rabbitMetrics.ConsumerCount)
	metrics.UpdateKEDAMetrics(kedaMetrics.DesiredReplicas, kedaMetrics.CurrentReplicas)

	s.analyzeAndRespond(w, r, telemetry, podMetrics, types.DataSourceLive)
}

func (s *Server) collectKEDA(pods []types.K8sMetrics, queueDepth, threshold int) *types.KEDAMetrics {
	if s.kedaCollector != nil {
		if k, err := s.kedaCollector.Collect(s.scaledObjectName); err == nil {
			k.IsFromKEDA = true
			return k
		}
	}
	// Without KEDA, estimate desired replicas the way the HPA computes them.
	// LastScalingEvent stays zero: it is unknown, and must not be guessed.
	return &types.KEDAMetrics{
		CurrentReplicas: countReady(pods),
		DesiredReplicas: calculateDesiredReplicas(queueDepth, threshold),
		IsFromKEDA:      false,
	}
}

// demoScenarios are the simulated scale-ups used when no cluster is connected.
// They rotate in order so repeated runs are reproducible, and each one has a
// different dominant delay.
var demoScenarios = []struct {
	coldStartMs, schedulingMs, metricLagMs int
}{
	{35000, 5000, 20000}, // cold start dominant
	{8000, 15000, 10000}, // scheduling dominant
	{8000, 5000, 50000},  // metric propagation lag dominant
}

func (s *Server) runSimulatedRCA(w http.ResponseWriter, r *http.Request, rabbitMetrics *types.RabbitMQMetrics) {
	queueDepth, messageRate := 0, 0.0
	if rabbitMetrics != nil {
		queueDepth, messageRate = rabbitMetrics.MessageCount, rabbitMetrics.MessageRate
	} else if cached := s.store.GetMetrics(); cached != nil {
		queueDepth, messageRate = cached.QueueDepth, cached.MessageRate
	}
	if queueDepth == 0 {
		WriteError(w, http.StatusBadRequest, "NO_WORKLOAD",
			"No active workload detected. Generate a workload first, then run RCA.", nil)
		return
	}

	sc := demoScenarios[(s.demoCounter.Add(1)-1)%uint64(len(demoScenarios))]
	telemetry, pods := syntheticScaleUp(time.Now(), sc.coldStartMs, sc.schedulingMs, sc.metricLagMs,
		queueDepth, messageRate, 1, calculateDesiredReplicas(queueDepth, s.threshold()))
	s.analyzeAndRespond(w, r, telemetry, pods, types.DataSourceSimulated)
}

// syntheticScaleUp builds a consistent timeline ending at now:
//
//	queue breach --metricLag--> pod created --scheduling--> scheduled --coldStart--> ready
//
// It is used by demo mode and by /api/rca/test.
func syntheticScaleUp(now time.Time, coldStartMs, schedulingMs, metricLagMs, queueDepth int,
	messageRate float64, currentReplicas, desiredReplicas int) (*types.TelemetryData, []types.K8sMetrics) {

	ms := func(v int) time.Duration { return time.Duration(v) * time.Millisecond }
	ready := now
	scheduled := ready.Add(-ms(coldStartMs))
	created := scheduled.Add(-ms(schedulingMs))
	breach := created.Add(-ms(metricLagMs))
	containerStart := scheduled.Add(ms(coldStartMs * 3 / 4)) // image pull takes most of a cold start

	pods := []types.K8sMetrics{{
		PodName:            fmt.Sprintf("consumer-%d", now.UnixMilli()%100000),
		Phase:              "Running",
		NodeName:           "simulated-node",
		CreatedTime:        &created,
		ScheduledTime:      &scheduled,
		ContainerStartTime: &containerStart,
		ReadyTime:          &ready,
	}}
	telemetry := &types.TelemetryData{
		Timestamp: now,
		RabbitMQMetrics: types.RabbitMQMetrics{
			QueueName:    "simulated",
			MessageCount: queueDepth,
			MessageRate:  messageRate,
			Timestamp:    now,
		},
		KEDAMetrics: types.KEDAMetrics{
			CurrentReplicas:  currentReplicas,
			DesiredReplicas:  desiredReplicas,
			LastScalingEvent: created,
		},
		QueueBreachTime: breach,
	}
	return telemetry, pods
}

func (s *Server) analyzeAndRespond(w http.ResponseWriter, r *http.Request,
	telemetry *types.TelemetryData, pods []types.K8sMetrics, source string) {

	start := time.Now()
	result := s.rcaEngine.AnalyzeWithML(r.Context(), telemetry, pods)
	duration := time.Since(start).Seconds()

	now := time.Now().Format(time.RFC3339)
	result.Timestamp = now
	result.DetectedAt = now
	result.DataSource = source
	result.Round()

	metrics.RecordRCAAnalysis(result.RootCause, result.MethodAgreement, result.FinalConfidence, duration)
	metrics.RecordRootCause(result.RootCause, result.SubCause)
	switch result.MethodAgreement {
	case "explainer_success", "explainer_fallback":
		metrics.MLServiceAvailable.Set(1)
	case "ml_unavailable":
		metrics.MLServiceAvailable.Set(0)
	}

	s.store.AddRCAResult(*result)
	writeJSON(w, http.StatusOK, result)
}

// WorkloadRequest represents workload generation request
type WorkloadRequest struct {
	Count int    `json:"count"`
	Size  int    `json:"size"`
	Mode  string `json:"mode"`
}

// sustainedRate is the publish rate for mode=sustained, in messages per second.
const sustainedRate = 100

// HandleGenerateWorkload publishes messages to the queue. A spike is published
// before responding; a sustained workload runs in the background at
// sustainedRate and the handler returns 202 Accepted.
func (s *Server) HandleGenerateWorkload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<16)
	var req WorkloadRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid request body",
			map[string]interface{}{"error": err.Error()})
		return
	}

	if req.Mode == "" {
		req.Mode = "spike"
	}
	if validationErrors := ValidateWorkloadRequest(&req); len(validationErrors) > 0 {
		writeValidationErrors(w, "Invalid request parameters", validationErrors)
		return
	}

	if s.workloadGen == nil {
		// Demo mode: track a simulated queue depth so RCA has a workload.
		now := time.Now()
		depth := req.Count
		if existing := s.store.GetMetrics(); existing != nil {
			depth += existing.QueueDepth
		}
		threshold := s.threshold()
		s.breach.Observe(depth, threshold, now)
		s.store.UpdateMetrics(&storage.MetricsSnapshot{
			Timestamp:             now,
			QueueDepth:            depth,
			DesiredReplicas:       calculateDesiredReplicas(depth, threshold),
			DesiredReplicasSource: "estimate",
			DataSource:            types.DataSourceSimulated,
			QueueThreshold:        threshold,
		})
		metrics.UpdateQueueMetrics(depth, 0)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"message":     fmt.Sprintf("Simulated %d messages (demo mode, no RabbitMQ connected)", req.Count),
			"data_source": types.DataSourceSimulated,
		})
		return
	}

	if req.Mode == "sustained" {
		duration := int(math.Ceil(float64(req.Count) / sustainedRate))
		go func() {
			if err := s.workloadGen.GenerateSustained(sustainedRate, duration, req.Size); err != nil {
				LogError("sustained workload", err)
			}
		}()
		writeJSON(w, http.StatusAccepted, map[string]interface{}{
			"message":     fmt.Sprintf("Publishing %d messages at %d msg/s over %ds", req.Count, sustainedRate, duration),
			"data_source": types.DataSourceLive,
		})
		return
	}

	if err := s.workloadGen.GenerateSpike(req.Count, req.Size); err != nil {
		WriteInternalError(w, "generate workload", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"message":     fmt.Sprintf("Published %d messages", req.Count),
		"data_source": types.DataSourceLive,
	})
}

// HandlePurgeQueue purges the RabbitMQ queue
func (s *Server) HandlePurgeQueue(w http.ResponseWriter, r *http.Request) {
	if s.workloadGen == nil {
		now := time.Now()
		threshold := s.threshold()
		s.breach.Observe(0, threshold, now)
		s.store.UpdateMetrics(&storage.MetricsSnapshot{
			Timestamp:             now,
			DataSource:            types.DataSourceSimulated,
			DesiredReplicasSource: "estimate",
			QueueThreshold:        threshold,
		})
		metrics.UpdateQueueMetrics(0, 0)
		writeJSON(w, http.StatusOK, map[string]string{"message": "Simulated queue cleared (demo mode)"})
		return
	}

	if err := s.workloadGen.PurgeQueue(); err != nil {
		WriteInternalError(w, "purge queue", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "Queue purged"})
}

// calculateDesiredReplicas estimates replicas the way the HPA does for a KEDA
// QueueLength trigger: ceil(queueDepth / threshold), between 1 and MaxReplicas.
func calculateDesiredReplicas(queueDepth, threshold int) int {
	if threshold <= 0 {
		threshold = config.DefaultQueueThreshold()
	}
	replicas := int(math.Ceil(float64(queueDepth) / float64(threshold)))
	if replicas < 1 {
		replicas = 1
	}
	if replicas > config.MaxReplicas {
		replicas = config.MaxReplicas
	}
	return replicas
}

func countReady(pods []types.K8sMetrics) int {
	n := 0
	for _, p := range pods {
		if p.ReadyTime != nil {
			n++
		}
	}
	return n
}

// HandleHealthCheck reports the reachability of each dependency and whether
// RCA runs on live or simulated data. The status is "healthy" when the API is
// serving; "degraded" when it can only run in demo mode or without ML.
func (s *Server) HandleHealthCheck(w http.ResponseWriter, r *http.Request) {
	_, rabbitErr := s.collectQueue()
	rabbitConnected := rabbitErr == nil
	k8sConnected := false
	if s.k8sCollector != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		k8sConnected = s.k8sCollector.Ping(ctx) == nil
		cancel()
	}
	kedaConnected := k8sConnected && s.kedaCollector != nil
	mlAvailable := s.mlEnabled && s.mlHealthy(r.Context())

	mode := ModeDemo
	if rabbitConnected && k8sConnected {
		mode = ModeLive
	}
	status := "healthy"
	if mode == ModeDemo || (s.mlEnabled && !mlAvailable) {
		status = "degraded"
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":     status,
		"mode":       mode,
		"rabbitmq":   map[string]bool{"connected": rabbitConnected},
		"kubernetes": map[string]bool{"connected": k8sConnected},
		"keda":       map[string]bool{"connected": kedaConnected},
		"ml_service": map[string]bool{"enabled": s.mlEnabled, "available": mlAvailable},
	})
}

func (s *Server) mlHealthy(ctx context.Context) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.mlURL+"/health", nil)
	if err != nil {
		return false
	}
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return false
	}
	resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

// TestRCARequest for injecting synthetic test data
type TestRCARequest struct {
	QueueDepth        int `json:"queue_depth"`
	MessageRate       int `json:"message_rate"`
	ConsumerCount     int `json:"consumer_count"`
	CurrentReplicas   int `json:"current_replicas"`
	DesiredReplicas   int `json:"desired_replicas"`
	ColdStartDelayMs  int `json:"cold_start_delay_ms"`
	SchedulingDelayMs int `json:"scheduling_delay_ms"`
	MetricLagMs       int `json:"metric_lag_ms"`
}

// HandleTestRCA runs RCA on a caller-supplied scale-up timeline. Results are
// marked data_source="synthetic".
func (s *Server) HandleTestRCA(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<16)
	var req TestRCARequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_REQUEST", "invalid request body",
			map[string]interface{}{"error": err.Error()})
		return
	}

	if validationErrors := ValidateTestRCARequest(&req); len(validationErrors) > 0 {
		writeValidationErrors(w, "Invalid test RCA parameters", validationErrors)
		return
	}

	telemetry, pods := syntheticScaleUp(time.Now(), req.ColdStartDelayMs, req.SchedulingDelayMs, req.MetricLagMs,
		req.QueueDepth, float64(req.MessageRate), req.CurrentReplicas, req.DesiredReplicas)
	telemetry.RabbitMQMetrics.QueueName = "test-queue"
	telemetry.RabbitMQMetrics.ConsumerCount = req.ConsumerCount
	pods[0].PodName = "synthetic-pod-1"
	pods[0].NodeName = "synthetic-node"

	s.analyzeAndRespond(w, r, telemetry, pods, types.DataSourceSynthetic)
}

func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		LogError("encode response", err)
	}
}

func writeValidationErrors(w http.ResponseWriter, message string, errs []ValidationError) {
	writeJSON(w, http.StatusBadRequest, map[string]interface{}{
		"error":   "VALIDATION_ERROR",
		"message": message,
		"errors":  errs,
	})
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
