<div align="center">

# RootLens

**Automated root cause analysis for KEDA autoscaling delays in Kubernetes**

[![Go](https://img.shields.io/badge/Go-1.25.5-00ADD8?style=flat&logo=go)](https://go.dev)
[![Python](https://img.shields.io/badge/Python-3.9+-3776AB?style=flat&logo=python)](https://www.python.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat&logo=react)](https://react.dev)
[![Kubernetes](https://img.shields.io/badge/Kubernetes-1.34+-326CE5?style=flat&logo=kubernetes)](https://kubernetes.io)
[![KEDA](https://img.shields.io/badge/KEDA-2.0+-00A3E0?style=flat)](https://keda.sh)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

When your pods scale too slowly, RootLens tells you exactly why and how confident it is.


</div>

---

## What It Does

KEDA watches a RabbitMQ queue and scales consumer pods up when messages pile up. But scaling is never instant. Pods can be slow for several reasons. RootLens monitors the full event chain and diagnoses the bottleneck automatically.

```
RabbitMQ message spike
  └─ KEDA detects queue depth, triggers scale-up
       └─ Kubernetes schedules new pods
            └─ Pods initialize and become ready
                 └─ RootLens observes the delay
                      ├─ Rule engine classifies primary cause    [60% weight]
                      ├─ ML explainer identifies sub-cause       [40% weight]
                      └─ Combined confidence + recommendation returned
```

Instead of correlating pod events, KEDA logs, and queue metrics by hand, you get a single diagnosis: **what caused the delay, why the engine is confident, and what to fix**.

---

## Root Cause Categories

| Category | Trigger Condition | Example Sub-causes |
|----------|-------------------|--------------------|
| **Pod Cold Start** | `ReadyTime − ScheduledTime > threshold` | Large image pull, slow registry, init container overhead, readiness probe failures |
| **Scheduling Delay** | `ScheduledTime − CreationTime > threshold` | CPU/memory contention, taint mismatch, node affinity rules, resource quota limits |
| **Metric Propagation Lag** | `FirstPodCreated − QueueBreachTime > threshold` | KEDA polling delay, metrics-server lag, HPA sync delay, Prometheus scrape gap |

Only pods created in the last 5 minutes, or not yet ready, are analysed; a pod still starting is measured up to now. `QueueBreachTime` is when queue depth first crossed the KEDA threshold, recorded by the API's background queue poller. The category with the largest delay above its threshold (cold start 2 s, scheduling 1 s, metric lag 5 s) is the root cause.

The ML explainer (a category-specific RandomForest trained on fault-injection runs) then classifies the sub-cause within that category. Below 50% confidence the sub-cause is reported as `undetermined`.

To reproduce the explainer accuracy figures (leave-one-out cross-validation with 95% confidence intervals and baselines), run `python evaluate_models.py` in `ml-integration/`. The dashboard's Research page explains what they show and their limitations.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                         RootLens                            │
│                                                             │
│  ┌──────────┐   ┌───────────────────────────────────────┐  │
│  │Dashboard │   │              Go API Server             │  │
│  │ React 19 │◄──│  /api/rca/run  /api/metrics  /api/health│  │
│  └──────────┘   └────────────────┬──────────────────────┘  │
│                                  │                          │
│                    ┌─────────────▼─────────────┐           │
│                    │     RCA Engine (Go)         │           │
│                    │  Rule-based + ML Router     │           │
│                    └──────┬──────────┬──────────┘           │
│                           │          │                       │
│              ┌────────────▼──┐  ┌───▼────────────────────┐ │
│              │  K8s / KEDA   │  │   ML Explainer Service  │ │
│              │  Collectors   │  │   Python / Flask        │ │
│              └───────────────┘  │   3 RandomForest models │ │
│                                 └────────────────────────┘ │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

---

## Quick start

**Demo mode, no cluster needed.** The API detects that RabbitMQ and Kubernetes are unreachable and runs analyses on simulated scale-ups. Every response is labelled `"data_source": "simulated"`.

```bash
# 1. ML explainer service (:5000)
cd ml-integration && pip install -r requirements.txt
gunicorn --bind :5000 predictor_service:app

# 2. API server (:8080)
make run

# 3. Dashboard (:3000)
cd dashboard && npm ci && npm start
```

**Full stack with Docker Compose** (RabbitMQ, ML service, API, dashboard, Prometheus, Grafana):

```bash
RABBITMQ_PASSWORD=change-me docker compose up --build
```

**Live mode on Minikube** with KEDA installed: apply `deployments/kubernetes/` (RabbitMQ, consumer, ScaledObject, API with read-only RBAC, ML service, dashboard). The API uses its in-cluster service account, or `KUBECONFIG` / `~/.kube/config` when run outside the cluster.

## API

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

Dashboard: `REACT_APP_API_URL`, see [dashboard/README.md](dashboard/README.md). Deployed without it (for example on Vercel), the dashboard runs a labelled browser demo that replays results recorded from the real engine.

## Testing

```bash
make test                # go vet + Go tests (race detector), ML service tests, dashboard tests
make test-integration    # RCA engine against a running ML service on :5000
```

## Repository layout

| Path | Contents |
|---|---|
| `cmd/server`, `pkg/` | Go API: collectors (Kubernetes, KEDA, RabbitMQ, events), RCA engine, ML client |
| `cmd/rootlens` | CLI: `generate`, `analyze`, `monitor`, `purge` against a cluster |
| `ml-integration/` | Explainer service, training data, training and evaluation scripts, trained models |
| `data-collection/` | Fault-injection experiment scripts, raw runs, feature conversion |
| `dashboard/` | React dashboard (Vercel-ready) |
| `deployments/` | Kubernetes manifests, RabbitMQ consumer, Grafana dashboard |
| `operator/` | `RootLens` custom resource types (separate Go module; controller not included) |
| `thesis/`, `docs/` | Thesis source and PDF |

## License

MIT, see [LICENSE](LICENSE).



