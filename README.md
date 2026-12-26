<div align="center">

# RootLens

**Explains why your KEDA autoscaling was slow, and how confident it is.**

[![Go](https://img.shields.io/badge/Go-1.25-00ADD8?style=flat-square&logo=go&logoColor=white)](https://go.dev)
[![Python](https://img.shields.io/badge/Python-3.9+-3776AB?style=flat-square&logo=python&logoColor=white)](https://www.python.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![KEDA](https://img.shields.io/badge/KEDA-2.x-0063B1?style=flat-square)](https://keda.sh)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

</div>

RootLens measures every step between a queue spike and a ready pod. A rule engine finds which delay dominated, and an ML explainer suggests the likely sub-cause. The result is one diagnosis with a confidence you can check.

> Research prototype built as a final-year project. It has not been tested with production workloads.

## How it works

```mermaid
flowchart LR
    Q[(RabbitMQ)] -->|queue depth| K[KEDA]
    K -->|scale out| P[Consumer pods]

    subgraph RootLens
        C["Collectors<br/>K8s · KEDA · RabbitMQ"]
        R["Rule engine<br/>which delay dominated"]
        M["ML explainer<br/>RandomForest per cause"]
        A[Go API]
        C --> R --> M
        R --> A
        M --> A
    end

    Q -.-> C
    K -.-> C
    P -.-> C
    A --> D[Dashboard]

    classDef core fill:#e8f0fe,stroke:#1f6feb,color:#0b1a33
    classDef ext fill:#f6f8fa,stroke:#94a3b8,color:#334155
    class C,R,M,A core
    class Q,K,P,D ext
    style RootLens fill:#ffffff,stroke:#1f6feb,color:#1f6feb
```

| Root cause | Measured as | Threshold |
|---|---|---|
| **Pod cold start** | Ready − Scheduled | 2 s |
| **Scheduling contention** | Scheduled − Created | 1 s |
| **Metric propagation lag** | First pod created − Queue breach | 5 s |

The largest delay above its threshold is the root cause. Its explainer then classifies the sub-cause (for example image pull latency or a taint conflict). Final confidence = **0.6 × rule + 0.4 × ML**.

## Quick start

```bash
# Demo mode: no cluster needed, results are labelled "simulated" (one terminal each)
cd ml-integration && pip install -r requirements.txt && gunicorn --bind :5000 predictor_service:app
make run                                     # API on :8080
cd dashboard && npm ci && npm start          # dashboard on :3000

# Full stack: RabbitMQ, ML service, API, dashboard, Prometheus, Grafana
RABBITMQ_PASSWORD=change-me docker compose up --build
```

To run in live mode on Minikube, see [`deployments/kubernetes`](deployments/kubernetes/README.md). The dashboard deploys to Vercel as-is; see [`dashboard`](dashboard/README.md). API endpoints and environment variables: [`docs/REFERENCE.md`](docs/REFERENCE.md).

## Repository

| Path | |
|---|---|
| [`cmd/`](cmd) · [`pkg/`](pkg) | Go API, RCA engine, collectors, CLI |
| [`ml-integration/`](ml-integration/README.md) | Explainer service, training and evaluation |
| [`data-collection/`](data-collection/README.md) | Fault-injection experiments and feature conversion |
| [`dashboard/`](dashboard/README.md) | React dashboard |
| [`deployments/`](deployments) | Kubernetes manifests, consumer, Grafana |
| [`operator/`](operator/README.md) | `RootLens` CRD types |
| [`thesis/`](thesis) · [`docs/`](docs) | Thesis source and PDF |

```bash
make test    # Go, ML service and dashboard tests
```

## License

MIT, see [LICENSE](LICENSE).
