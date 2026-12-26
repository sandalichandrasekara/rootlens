package api

import (
	"net/http"

	"github.com/prometheus/client_golang/prometheus/promhttp"
)

// NewRouter wires the HTTP routes and middleware. Routes are method-scoped, so
// for example GET /api/rca/run returns 405 instead of running an analysis.
func NewRouter(s *Server) http.Handler {
	mux := http.NewServeMux()
	jsonBody := func(h http.HandlerFunc) http.HandlerFunc { return EnforceJSONContentType(h) }

	mux.Handle("GET /metrics", promhttp.Handler())
	// Liveness/readiness probe: the process is serving. Unlike /api/health it
	// does not call RabbitMQ, Kubernetes or the ML service, so a slow
	// dependency cannot get the pod restarted (the API runs degraded instead).
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /api/health", s.HandleHealthCheck)
	mux.HandleFunc("GET /api/metrics", s.HandleGetMetrics)
	mux.HandleFunc("POST /api/rca/run", jsonBody(s.HandleRunRCA))
	mux.HandleFunc("GET /api/rca/latest", s.HandleGetLatestRCA)
	mux.HandleFunc("GET /api/rca/history", s.HandleGetRCAHistory)
	mux.HandleFunc("GET /api/rca/stats", s.HandleGetRCAStats)
	mux.HandleFunc("DELETE /api/rca/clear", s.HandleClearRCAHistory)
	mux.HandleFunc("POST /api/rca/test", jsonBody(s.HandleTestRCA))
	mux.HandleFunc("POST /api/workload/generate", jsonBody(s.HandleGenerateWorkload))
	mux.HandleFunc("POST /api/workload/purge", jsonBody(s.HandlePurgeQueue))

	return SecurityHeaders(CORSMiddleware(InstrumentRequests(mux)))
}
