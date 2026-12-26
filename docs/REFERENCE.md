# Reference

HTTP API and configuration of the RootLens API server.

## HTTP API

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | `status` (`healthy` / `degraded`), `mode` (`live` / `demo`), and connectivity of RabbitMQ, Kubernetes, KEDA and the ML service |
| `GET` | `/api/metrics` | Queue depth, consumers, pods (total and ready), desired replicas and their source (`keda` or `estimate`), message rate |
| `POST` | `/api/rca/run` | Run an analysis. `400 NO_WORKLOAD` if the queue is empty; `503` if pods cannot be listed |
| `POST` | `/api/rca/test` | Analyse given delays: `{"cold_start_delay_ms", "scheduling_delay_ms", "metric_lag_ms", "queue_depth", ...}` |
| `GET` | `/api/rca/latest` · `/api/rca/history` · `/api/rca/stats` | Stored results (in memory). `latest` is `404` when empty |
| `DELETE` | `/api/rca/clear` | Clear stored results |
| `POST` | `/api/workload/generate` | Publish messages: `{"count", "size", "mode"}`, mode `spike` (default) or `sustained` (published in the background, `202`) |
| `POST` | `/api/workload/purge` | Empty the queue |
| `GET` | `/healthz` · `/metrics` | Liveness probe (no dependency calls) · Prometheus metrics |

An analysis result contains `root_cause`, `rule_based_confidence`, `sub_cause`, `sub_cause_probabilities`, `sub_cause_explanation`, `sub_cause_model_quality`, `final_confidence` (`rule_weight × rule + ml_weight × ML`), `delays` with their thresholds, `evidence`, `recommendations` and `data_source` (`live`, `simulated` or `synthetic`).

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | API listening port |
| `ALLOWED_ORIGIN` | — | Extra comma-separated CORS origins, added to localhost and rootlens.xyz (set it to the Vercel URL); `*` allows any |
| `RABBITMQ_HOST` / `_PORT` / `_USERNAME` / `_PASSWORD` / `_QUEUE` | `localhost` / `5672` / `guest` / `guest` / `rootlens-tasks` | Queue to monitor and publish to |
| `K8S_NAMESPACE` | `default` | Namespace of the consumer pods |
| `POD_LABEL_SELECTOR` | `app=consumer` | Selects the scaled pods |
| `KEDA_SCALED_OBJECT_NAME` | `rabbitmq-consumer-scaler` | ScaledObject to read threshold and replicas from |
| `RCA_QUEUE_THRESHOLD` | `50` | Messages per replica, used only when the ScaledObject cannot be read |
| `QUEUE_POLL_INTERVAL_SECONDS` | `2` | How often the queue is sampled to detect a threshold breach |
| `ML_ENABLED` / `ML_SERVICE_URL` / `ML_TIMEOUT_SECONDS` | `true` / `http://localhost:5000` / `2` | ML explainer service |
| `ML_RULE_WEIGHT` / `ML_WEIGHT` | `0.6` / `0.4` | Confidence weights (normalised to sum to 1) |

Dashboard: `REACT_APP_API_URL`, see [dashboard/README.md](../dashboard/README.md). Deployed without it (for example on Vercel), the dashboard runs a labelled browser demo that replays results recorded from the real engine.
