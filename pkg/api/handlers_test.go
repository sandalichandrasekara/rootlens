package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/sandalichandrasekara/rootlens/pkg/rca"
	"github.com/sandalichandrasekara/rootlens/pkg/storage"
	"github.com/sandalichandrasekara/rootlens/pkg/types"
)

// demoServer is a Server with no RabbitMQ, Kubernetes or ML connection: the
// configuration of a hosted demo.
func demoServer() *Server {
	return &Server{
		store: storage.NewStore(),
		rcaEngine: rca.NewEngineWithML(types.RCAConfig{
			ColdStartThresholdSeconds:  2,
			SchedulingThresholdSeconds: 1,
			MetricLagThresholdSeconds:  5,
		}, types.MLConfig{Enabled: false}, nil),
		breach:         rca.NewBreachTracker(),
		httpClient:     &http.Client{Timeout: 100 * time.Millisecond},
		mlURL:          "http://127.0.0.1:1",
		queueThreshold: 50,
	}
}

func do(t *testing.T, h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder, v interface{}) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
}

func TestRoutesAreMethodScoped(t *testing.T) {
	h := NewRouter(demoServer())
	cases := []struct{ method, path string }{
		{http.MethodGet, "/api/rca/run"},
		{http.MethodGet, "/api/rca/clear"},
		{http.MethodPost, "/api/health"},
	}
	for _, c := range cases {
		if rec := do(t, h, c.method, c.path, ""); rec.Code != http.StatusMethodNotAllowed {
			t.Errorf("%s %s = %d, want 405", c.method, c.path, rec.Code)
		}
	}
}

func TestHealthzDoesNotTouchDependencies(t *testing.T) {
	rec := do(t, NewRouter(demoServer()), http.MethodGet, "/healthz", "")
	if rec.Code != http.StatusOK || rec.Body.String() != "ok" {
		t.Fatalf("healthz = %d %q", rec.Code, rec.Body.String())
	}
}

func TestJSONContentTypeAcceptsCharset(t *testing.T) {
	h := NewRouter(demoServer())
	req := httptest.NewRequest(http.MethodPost, "/api/rca/test", strings.NewReader(`{"cold_start_delay_ms":1000}`))
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/rca/test", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "text/plain")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("text/plain status = %d, want 415", rec.Code)
	}
}

func TestTestRCAClassifiesInjectedDelays(t *testing.T) {
	h := NewRouter(demoServer())
	cases := []struct {
		body string
		want types.RootCauseType
	}{
		{`{"queue_depth":500,"current_replicas":1,"desired_replicas":5,"cold_start_delay_ms":20000,"scheduling_delay_ms":2000,"metric_lag_ms":3000}`, types.ColdStart},
		{`{"queue_depth":500,"current_replicas":1,"desired_replicas":5,"cold_start_delay_ms":2000,"scheduling_delay_ms":15000,"metric_lag_ms":3000}`, types.SchedulingDelay},
		{`{"queue_depth":500,"current_replicas":1,"desired_replicas":5,"cold_start_delay_ms":2000,"scheduling_delay_ms":1000,"metric_lag_ms":25000}`, types.MetricPropagationLag},
	}
	for _, c := range cases {
		rec := do(t, h, http.MethodPost, "/api/rca/test", c.body)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		var result types.EnhancedRCAResult
		decode(t, rec, &result)
		if types.RootCauseType(result.RootCause) != c.want {
			t.Errorf("root cause = %s, want %s", result.RootCause, c.want)
		}
		if result.DataSource != types.DataSourceSynthetic {
			t.Errorf("data_source = %q, want synthetic", result.DataSource)
		}
		if result.Delays == nil {
			t.Fatal("missing delay breakdown")
		}
	}

	// The injected delays must come back as measured.
	rec := do(t, h, http.MethodPost, "/api/rca/test", cases[1].body)
	var result types.EnhancedRCAResult
	decode(t, rec, &result)
	d := result.Delays
	if d.ColdStartSeconds != 2 || d.SchedulingSeconds != 15 || d.MetricLagSeconds != 3 {
		t.Errorf("delays = %+v, want cold 2 / scheduling 15 / lag 3", d)
	}
}

func TestDemoModeRCA(t *testing.T) {
	h := NewRouter(demoServer())

	if rec := do(t, h, http.MethodPost, "/api/rca/run", "{}"); rec.Code != http.StatusBadRequest {
		t.Fatalf("RCA without workload = %d, want 400", rec.Code)
	}

	rec := do(t, h, http.MethodPost, "/api/workload/generate", `{"count":500,"size":1024}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("generate = %d: %s", rec.Code, rec.Body.String())
	}

	// The demo scenarios rotate deterministically through all three causes.
	want := []types.RootCauseType{types.ColdStart, types.SchedulingDelay, types.MetricPropagationLag, types.ColdStart}
	for i, w := range want {
		rec := do(t, h, http.MethodPost, "/api/rca/run", "{}")
		if rec.Code != http.StatusOK {
			t.Fatalf("run %d = %d: %s", i, rec.Code, rec.Body.String())
		}
		var result types.EnhancedRCAResult
		decode(t, rec, &result)
		if types.RootCauseType(result.RootCause) != w {
			t.Errorf("run %d root cause = %s, want %s", i, result.RootCause, w)
		}
		if result.DataSource != types.DataSourceSimulated {
			t.Errorf("run %d data_source = %q, want simulated", i, result.DataSource)
		}
	}

	var history []types.EnhancedRCAResult
	decode(t, do(t, h, http.MethodGet, "/api/rca/history", ""), &history)
	if len(history) != len(want) {
		t.Errorf("history length = %d, want %d", len(history), len(want))
	}

	if rec := do(t, h, http.MethodDelete, "/api/rca/clear", ""); rec.Code != http.StatusOK {
		t.Fatalf("clear = %d", rec.Code)
	}
	if rec := do(t, h, http.MethodGet, "/api/rca/latest", ""); rec.Code != http.StatusNotFound {
		t.Errorf("latest after clear = %d, want 404", rec.Code)
	}
}

func TestDemoModeMetricsAndHealth(t *testing.T) {
	h := NewRouter(demoServer())
	do(t, h, http.MethodPost, "/api/workload/generate", `{"count":120,"size":512}`)

	var snap storage.MetricsSnapshot
	decode(t, do(t, h, http.MethodGet, "/api/metrics", ""), &snap)
	if snap.QueueDepth != 120 || snap.DataSource != types.DataSourceSimulated {
		t.Errorf("metrics = %+v, want depth 120 simulated", snap)
	}
	if snap.DesiredReplicas != 3 { // ceil(120/50)
		t.Errorf("desired replicas = %d, want 3", snap.DesiredReplicas)
	}
	first := snap.Timestamp
	time.Sleep(5 * time.Millisecond)
	decode(t, do(t, h, http.MethodGet, "/api/metrics", ""), &snap)
	if !snap.Timestamp.After(first) {
		t.Errorf("demo metrics timestamp did not advance (%v then %v): charts would plot every sample at one time", first, snap.Timestamp)
	}

	var health struct {
		Status    string          `json:"status"`
		Mode      string          `json:"mode"`
		MLService map[string]bool `json:"ml_service"`
	}
	decode(t, do(t, h, http.MethodGet, "/api/health", ""), &health)
	if health.Mode != ModeDemo || health.Status != "degraded" {
		t.Errorf("health = %+v, want demo/degraded", health)
	}

	do(t, h, http.MethodPost, "/api/workload/purge", "{}")
	decode(t, do(t, h, http.MethodGet, "/api/metrics", ""), &snap)
	if snap.QueueDepth != 0 {
		t.Errorf("depth after purge = %d, want 0", snap.QueueDepth)
	}
}

func TestValidationErrorsUseJSONFieldNames(t *testing.T) {
	rec := do(t, NewRouter(demoServer()), http.MethodPost, "/api/workload/generate", `{"count":0,"size":1024}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `"field":"count"`) {
		t.Errorf("expected lower-case JSON field names, got %s", rec.Body.String())
	}
}

func TestCalculateDesiredReplicas(t *testing.T) {
	cases := []struct{ depth, threshold, want int }{
		{0, 50, 1},
		{50, 50, 1},
		{51, 50, 2}, // HPA rounds up
		{499, 50, 10},
		{100000, 50, 10}, // capped at maxReplicaCount
	}
	for _, c := range cases {
		if got := calculateDesiredReplicas(c.depth, c.threshold); got != c.want {
			t.Errorf("calculateDesiredReplicas(%d, %d) = %d, want %d", c.depth, c.threshold, got, c.want)
		}
	}
}

func TestCORSWildcard(t *testing.T) {
	t.Setenv("ALLOWED_ORIGIN", "*")
	h := NewRouter(demoServer())
	req := httptest.NewRequest(http.MethodOptions, "/api/rca/run", nil)
	req.Header.Set("Origin", "http://192.168.49.2:30000")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://192.168.49.2:30000" {
		t.Errorf("wildcard: allow-origin header = %q", got)
	}
}

func TestCORS(t *testing.T) {
	h := NewRouter(demoServer())
	req := httptest.NewRequest(http.MethodOptions, "/api/rca/run", nil)
	req.Header.Set("Origin", "http://localhost:3000")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:3000" {
		t.Errorf("allowed origin header = %q", got)
	}

	req = httptest.NewRequest(http.MethodOptions, "/api/rca/run", nil)
	req.Header.Set("Origin", "https://evil.example")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Errorf("disallowed origin got header %q", got)
	}
}
