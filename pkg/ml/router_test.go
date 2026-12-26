package ml

import (
	"math"
	"testing"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/types"
)

// Keys each Python extractor reads (ml-integration/features/*_features.py).
// Anything else the router sends is ignored by the model, so a typo here
// would silently fall back to a training default: training/serving skew.
var extractorInputs = map[string][]string{
	"cold_start": {
		"image_pull_duration_seconds", "image_pull_errors", "is_first_pull_on_node", "image_size_estimate_mb",
		"init_container_count", "init_container_duration_seconds", "readiness_probe_failures",
		"readiness_probe_period_seconds", "readiness_probe_timeout_seconds",
		"container_create_duration_seconds", "total_cold_start_seconds",
	},
	"scheduling": {
		"scheduling_duration_seconds", "scheduling_attempts", "has_node_selector", "has_node_affinity",
		"has_tolerations", "pod_priority", "cpu_request_millicores", "memory_request_mb",
		"node_count_in_cluster", "available_cpu_millicores",
	},
	"metric_propagation": {
		"metric_lag_seconds", "keda_polling_interval_seconds", "keda_cooldown_period_seconds",
		"trigger_threshold", "time_since_last_scale_seconds", "queue_depth_at_lag",
		"current_replicas", "desired_replicas", "hpa_sync_period_seconds",
	},
}

func at(base time.Time, seconds float64) *time.Time {
	t := base.Add(time.Duration(seconds * float64(time.Second)))
	return &t
}

func assertContract(t *testing.T, category string, metrics map[string]interface{}) {
	t.Helper()
	allowed := map[string]bool{}
	for _, k := range extractorInputs[category] {
		allowed[k] = true
		if _, ok := metrics[k]; !ok {
			t.Errorf("%s: model input %q not sent", category, k)
		}
	}
	for k, v := range metrics {
		if !allowed[k] {
			t.Errorf("%s: sends %q, which the model does not read", category, k)
		}
		f, ok := v.(float64)
		if !ok || math.IsNaN(f) || math.IsInf(f, 0) {
			t.Errorf("%s: %q = %#v, want a finite float64", category, k, v)
		}
	}
}

func TestPrepareMetricsForColdStart(t *testing.T) {
	created := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	pod := &types.K8sMetrics{
		CreatedTime:                  &created,
		ScheduledTime:                at(created, 1),
		ContainerStartTime:           at(created, 31),
		ReadyTime:                    at(created, 36),
		ImagePullDuration:            28 * time.Second,
		ImagePulled:                  true,
		ImageSizeBytes:               200 * 1024 * 1024,
		InitContainerCount:           1,
		ReadinessProbePeriodSeconds:  5,
		ReadinessProbeTimeoutSeconds: 2,
	}
	m := PrepareMetricsForColdStart(pod, created.Add(time.Minute))
	assertContract(t, "cold_start", m)

	// Same definitions as data-collection/convert_cold_start_features.py:
	// both durations are measured from pod creation.
	want := map[string]float64{
		"container_create_duration_seconds": 31,
		"total_cold_start_seconds":          36,
		"image_size_estimate_mb":            200,
		"is_first_pull_on_node":             1,
		"readiness_probe_period_seconds":    5,
		"readiness_probe_timeout_seconds":   2,
		"init_container_count":              1,
	}
	for k, v := range want {
		if m[k] != v {
			t.Errorf("%s = %v, want %v", k, m[k], v)
		}
	}
}

func TestPrepareMetricsForColdStartDefaultsAndUnfinishedPod(t *testing.T) {
	created := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	now := created.Add(20 * time.Second)
	m := PrepareMetricsForColdStart(&types.K8sMetrics{CreatedTime: &created, ScheduledTime: at(created, 1)}, now)
	assertContract(t, "cold_start", m)

	// A pod that is not ready yet is measured up to now, not reported as 0.
	if m["total_cold_start_seconds"] != 20.0 {
		t.Errorf("total_cold_start_seconds = %v, want 20", m["total_cold_start_seconds"])
	}
	// No Pulled event and no probe: the defaults the training data used.
	for k, v := range map[string]float64{
		"image_size_estimate_mb": 100, "is_first_pull_on_node": 0,
		"readiness_probe_period_seconds": 10, "readiness_probe_timeout_seconds": 1,
	} {
		if m[k] != v {
			t.Errorf("%s = %v, want default %v", k, m[k], v)
		}
	}
}

func TestPrepareMetricsForScheduling(t *testing.T) {
	created := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	telemetry := &types.TelemetryData{Timestamp: created.Add(45 * time.Second)}

	scheduled := PrepareMetricsForScheduling(&types.K8sMetrics{
		CreatedTime: &created, ScheduledTime: at(created, 12), SchedulingAttempts: 4,
		HasNodeAffinity: true, CPURequestMillicores: 500, MemoryRequestMB: 256,
	}, telemetry)
	assertContract(t, "scheduling", scheduled)
	for k, v := range map[string]float64{
		"scheduling_duration_seconds": 12, "scheduling_attempts": 4, "has_node_affinity": 1,
		"cpu_request_millicores": 500, "memory_request_mb": 256,
	} {
		if scheduled[k] != v {
			t.Errorf("%s = %v, want %v", k, scheduled[k], v)
		}
	}

	pending := PrepareMetricsForScheduling(&types.K8sMetrics{CreatedTime: &created}, telemetry)
	assertContract(t, "scheduling", pending)
	if pending["scheduling_duration_seconds"] != 45.0 {
		t.Errorf("pending pod: scheduling_duration_seconds = %v, want 45 (up to telemetry time)", pending["scheduling_duration_seconds"])
	}
	if pending["scheduling_attempts"] != 1.0 {
		t.Errorf("no FailedScheduling events: scheduling_attempts = %v, want 1", pending["scheduling_attempts"])
	}
}

func TestPrepareMetricsForMetricPropagation(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	telemetry := &types.TelemetryData{
		Timestamp:       now,
		RabbitMQMetrics: types.RabbitMQMetrics{MessageCount: 500},
		KEDAMetrics: types.KEDAMetrics{
			CurrentReplicas: 1, DesiredReplicas: 10, LastScalingEvent: now.Add(-90 * time.Second),
			KEDAConfig: &types.ScaledObjectConfig{PollingInterval: 15, CooldownPeriod: 60, TriggerThreshold: 50},
		},
	}
	m := PrepareMetricsForMetricPropagation(telemetry, 22)
	assertContract(t, "metric_propagation", m)
	for k, v := range map[string]float64{
		"metric_lag_seconds": 22, "keda_polling_interval_seconds": 15, "trigger_threshold": 50,
		"queue_depth_at_lag": 500, "time_since_last_scale_seconds": 90,
	} {
		if m[k] != v {
			t.Errorf("%s = %v, want %v", k, m[k], v)
		}
	}
}
