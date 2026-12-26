package rca

import (
	"context"
	"testing"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/types"
)

func ptrTime(t time.Time) *time.Time { return &t }

// pod builds pod timestamps as offsets (in seconds) before now. A negative
// offset means "not reached yet" and leaves the timestamp nil.
func pod(now time.Time, created, scheduled, started, ready float64) types.K8sMetrics {
	at := func(s float64) *time.Time {
		if s < 0 {
			return nil
		}
		return ptrTime(now.Add(-time.Duration(s * float64(time.Second))))
	}
	return types.K8sMetrics{
		PodName:            "consumer",
		CreatedTime:        at(created),
		ScheduledTime:      at(scheduled),
		ContainerStartTime: at(started),
		ReadyTime:          at(ready),
	}
}

func telemetryAt(now time.Time, depth, current, desired int, breachSecondsAgo float64) *types.TelemetryData {
	t := &types.TelemetryData{
		Timestamp:       now,
		RabbitMQMetrics: types.RabbitMQMetrics{MessageCount: depth, Timestamp: now},
		KEDAMetrics:     types.KEDAMetrics{CurrentReplicas: current, DesiredReplicas: desired},
	}
	if breachSecondsAgo >= 0 {
		t.QueueBreachTime = now.Add(-time.Duration(breachSecondsAgo * float64(time.Second)))
	}
	return t
}

func testEngine() *Engine {
	return NewEngine(types.RCAConfig{
		ColdStartThresholdSeconds:  5,
		SchedulingThresholdSeconds: 3,
		MetricLagThresholdSeconds:  5,
	})
}

func TestAnalyze(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)

	cases := []struct {
		name      string
		telemetry *types.TelemetryData
		pods      []types.K8sMetrics
		want      types.RootCauseType
		wantCold  float64
		wantSched float64
		wantLag   float64
	}{
		{
			name:      "no pods and no breach",
			telemetry: telemetryAt(now, 100, 1, 5, -1),
			want:      types.Unknown,
		},
		{
			name:      "cold start dominant",
			telemetry: telemetryAt(now, 100, 1, 5, 4.5),
			// breach 4.5s ago -> created 4s ago (0.5s lag) -> scheduled 3.5s ago -> ready 0.5s ago
			pods:     []types.K8sMetrics{pod(now, 4, 3.5, 1, 0.5)},
			want:     types.ColdStart,
			wantCold: 3, wantSched: 0.5, wantLag: 0.5,
		},
		{
			name:      "scheduling dominant",
			telemetry: telemetryAt(now, 100, 1, 5, 4.5),
			pods:      []types.K8sMetrics{pod(now, 4, 1, 0.8, 0.5)},
			want:      types.SchedulingDelay,
			wantCold:  0.5, wantSched: 3, wantLag: 0.5,
		},
		{
			name:      "metric propagation lag dominant",
			telemetry: telemetryAt(now, 100, 1, 5, 7),
			pods:      []types.K8sMetrics{pod(now, 3, 2, 1, 0)},
			want:      types.MetricPropagationLag,
			wantCold:  2, wantSched: 1, wantLag: 4,
		},
		{
			// A slow image pull happens after scheduling. It is cold start,
			// not scheduling (regression test for the old definition).
			name:      "slow image pull is cold start",
			telemetry: telemetryAt(now, 500, 1, 3, 42),
			pods:      []types.K8sMetrics{pod(now, 41, 40, 2, 0.5)},
			want:      types.ColdStart,
			wantCold:  39.5, wantSched: 1, wantLag: 1,
		},
		{
			// A pod stuck in Pending is the scheduling problem; its delay
			// grows until now.
			name:      "pending pod counts as scheduling delay",
			telemetry: telemetryAt(now, 500, 1, 3, 21),
			pods:      []types.K8sMetrics{pod(now, 20, -1, -1, -1)},
			want:      types.SchedulingDelay,
			wantSched: 20, wantLag: 1,
		},
		{
			// Steady-state replicas from an hour ago must not contribute
			// their old start-up times.
			name:      "pods outside the scaling window are ignored",
			telemetry: telemetryAt(now, 500, 1, 3, 11),
			pods: []types.K8sMetrics{
				pod(now, 3600, 3500, 3400, 3300), // old: 100s scheduling, 200s cold start
				pod(now, 10, 9, 5, 4),            // new: 1s scheduling, 5s cold start
			},
			want:     types.ColdStart,
			wantCold: 5, wantSched: 1, wantLag: 1,
		},
		{
			// Scale from zero: no pods yet, KEDA has not reacted.
			name:      "scale from zero with no pod yet is metric lag",
			telemetry: telemetryAt(now, 500, 0, 3, 12),
			want:      types.MetricPropagationLag,
			wantLag:   12,
		},
		{
			name:      "breach not observed leaves metric lag at zero",
			telemetry: telemetryAt(now, 500, 1, 3, -1),
			pods:      []types.K8sMetrics{pod(now, 10, 9, 5, 4)},
			want:      types.ColdStart,
			wantCold:  5, wantSched: 1,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			result, err := testEngine().Analyze(tc.telemetry, tc.pods)
			if err != nil {
				t.Fatalf("Analyze: %v", err)
			}
			if result.RootCause != tc.want {
				t.Fatalf("root cause = %s, want %s (evidence: %v)", result.RootCause, tc.want, result.Evidence)
			}
			if tc.want == types.Unknown {
				return
			}
			check := func(key string, want float64) {
				got, _ := result.Metrics[key].(float64)
				if diff := got - want; diff > 0.01 || diff < -0.01 {
					t.Errorf("%s = %.2f, want %.2f", key, got, want)
				}
			}
			check("cold_start_delay_seconds", tc.wantCold)
			check("scheduling_delay_seconds", tc.wantSched)
			check("metric_lag_seconds", tc.wantLag)
		})
	}
}

func TestAnalyzeNoRecentScaling(t *testing.T) {
	now := time.Now()
	// Only an old pod, and KEDA wants no more replicas.
	result, err := testEngine().Analyze(telemetryAt(now, 10, 1, 1, -1),
		[]types.K8sMetrics{pod(now, 3600, 3599, 3598, 3597)})
	if err != nil {
		t.Fatal(err)
	}
	if result.RootCause != types.Unknown {
		t.Fatalf("root cause = %s, want UNKNOWN", result.RootCause)
	}
}

func TestAnalyzeConfidenceDependsOnThreshold(t *testing.T) {
	now := time.Now()
	above, _ := testEngine().Analyze(telemetryAt(now, 100, 1, 3, -1), []types.K8sMetrics{pod(now, 11, 10, 2, 0)})
	below, _ := testEngine().Analyze(telemetryAt(now, 100, 1, 3, -1), []types.K8sMetrics{pod(now, 4.5, 4, 1, 0)})
	if above.RootCause != types.ColdStart || below.RootCause != types.ColdStart {
		t.Fatalf("expected cold start for both, got %s / %s", above.RootCause, below.RootCause)
	}
	if above.Confidence <= below.Confidence {
		t.Errorf("confidence above threshold (%.2f) should exceed below threshold (%.2f)", above.Confidence, below.Confidence)
	}
}

func TestAnalyzeWithMLDisabledIncludesDelays(t *testing.T) {
	now := time.Now()
	e := testEngine()
	e.RuleWeight, e.MLWeight = 0.6, 0.4

	result := e.AnalyzeWithML(context.Background(), telemetryAt(now, 100, 1, 5, 4.5),
		[]types.K8sMetrics{pod(now, 4, 1, 0.8, 0.5)})

	if result.MethodAgreement != "ml_disabled" {
		t.Errorf("method agreement = %q, want ml_disabled", result.MethodAgreement)
	}
	if result.FinalConfidence != result.RuleBasedConfidence {
		t.Errorf("without ML the final confidence should equal the rule confidence")
	}
	if result.Delays == nil || result.Delays.SchedulingSeconds < 2.9 {
		t.Fatalf("expected delay breakdown with ~3s scheduling, got %+v", result.Delays)
	}
	if result.Delays.SchedulingThresholdSeconds != 3 {
		t.Errorf("scheduling threshold = %v, want 3", result.Delays.SchedulingThresholdSeconds)
	}
	if len(result.ContributingCauses) == 0 {
		t.Error("expected contributing causes")
	}
}

func TestAnalyzeWithMLUnknownSkipsExplainer(t *testing.T) {
	result := testEngine().AnalyzeWithML(context.Background(), telemetryAt(time.Now(), 100, 1, 5, -1), nil)
	if result.MethodAgreement != "no_scaling_detected" {
		t.Errorf("method agreement = %q, want no_scaling_detected", result.MethodAgreement)
	}
}
