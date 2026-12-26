# RootLens Operator API

The `RootLens` custom resource types (`rca.rootlens.io/v1alpha1`), scaffolded with kubebuilder v4.

**Scope:** this module contains the API types only. The reconciler, CRD manifests, Helm chart and container image are not part of this repository; deploy RootLens with the manifests in [`deployments/kubernetes/`](../deployments/kubernetes/) or with Docker Compose (see the [root README](../README.md)).

It is a separate Go module (`github.com/sandyyy/rootlens-operator`) because it depends on controller-runtime, which the API server does not use.

## Types

| Field | Purpose |
|---|---|
| `version`, `imagePullPolicy`, `imagePullSecrets` | Image tag and pull settings for all components |
| `components.api` / `mlService` / `dashboard` / `consumer` | Replicas, image, resources (and ML request timeout) |
| `components.internalRabbitMQ` | Optional in-cluster RabbitMQ (replicas, storage) |
| `rabbitmq` | External broker connection; password from a Secret |
| `rca` | Delay thresholds (cold start 2 s, scheduling 1 s, metric lag 5 s) and rule/ML weights (0.6 / 0.4) |
| `scaling` | KEDA ScaledObject settings (min/max replicas, messages per pod, polling, cooldown) |
| `networking` | Service types and optional Ingress |
| `monitoring` | Prometheus scraping |

The status reports a phase, per-component readiness and standard conditions.

## Example

```yaml
apiVersion: rca.rootlens.io/v1alpha1
kind: RootLens
metadata:
  name: rootlens
spec:
  rabbitmq:
    host: rabbitmq.default.svc
    queue: rootlens-tasks
    passwordSecret: { name: rabbitmq-secret, key: password }
  rca:
    coldStartThreshold: 2
    schedulingThreshold: 1
    metricLagThreshold: 5
    ruleWeight: "0.6"
    mlWeight: "0.4"
  scaling:
    minReplicas: 0
    maxReplicas: 10
    messagesPerPod: 50
```

## Development

```bash
go build ./... && go vet ./...

# Regenerate deepcopy functions after changing the types
go run sigs.k8s.io/controller-tools/cmd/controller-gen@v0.19.0 object paths=./...
```
