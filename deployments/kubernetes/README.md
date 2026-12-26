# Kubernetes Manifests

Raw manifests for running RootLens in live mode on a local Minikube cluster.

## Prerequisites

- Minikube with [KEDA](https://keda.sh/docs/latest/deploy/) installed
- For `monitoring.yaml` only: the Prometheus Operator CRDs (e.g. kube-prometheus-stack). Skip that file otherwise.

## Usage

```bash
# 1. Build images inside Minikube's Docker daemon
eval $(minikube docker-env)
docker build -f Dockerfile.api -t rootlens-api:latest .
docker build -t rootlens-ml:latest ./ml-integration
docker build -t rabbitmq-consumer:latest ./deployments/consumer
docker build -t rootlens-dashboard:latest \
  --build-arg REACT_APP_API_URL=http://$(minikube ip):30080 ./dashboard

# 2. Namespace and secrets (not committed)
kubectl create namespace rabbitmq
kubectl -n rabbitmq create secret generic rabbitmq-secrets \
  --from-literal=username=admin --from-literal=password=<PASSWORD>
kubectl create secret generic rootlens-secrets \
  --from-literal=RABBITMQ_USERNAME=admin --from-literal=RABBITMQ_PASSWORD=<PASSWORD>
kubectl create secret generic keda-rabbitmq-secret \
  --from-literal=connection-string="amqp://admin:<PASSWORD>@rabbitmq.rabbitmq.svc.cluster.local:5672/"

# 3. Deploy
kubectl apply -f deployments/kubernetes/
```

The dashboard is served on NodePort `30001` and the API on `30080` (`minikube ip`). The API reads pods, events and the ScaledObject through a read-only service account (`rootlens-api`).

## Files

| File | Resource |
|------|----------|
| `configmap.yaml` | API configuration (RabbitMQ host, ML service URL, CORS) |
| `api-deployment.yaml` | RootLens API, service account and read-only RBAC |
| `ml-service-deployment.yaml` | ML explainer service |
| `dashboard-deployment.yaml` | React dashboard |
| `consumer-deployment.yaml` | RabbitMQ consumer (the workload KEDA scales) |
| `keda-scaledobject.yaml` | KEDA TriggerAuthentication and ScaledObject (50 messages per replica, max 10) |
| `rabbitmq.yaml` | RabbitMQ StatefulSet in the `rabbitmq` namespace |
| `monitoring.yaml` | ServiceMonitor for Prometheus scraping |

## Limitations

- `imagePullPolicy: IfNotPresent`: images must be built in Minikube's Docker daemon.
- Changes are applied manually with `kubectl apply`.
