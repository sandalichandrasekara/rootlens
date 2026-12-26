# ML Explainer Service

> Flask service that identifies the sub-cause within a root-cause category detected by the RootLens rule engine.

Three RandomForest classifiers, one per category, trained on fault-injection runs from a single-node Minikube cluster. The Go API calls the matching explainer after the rule engine has classified the delay. If the service is down, the API still returns the rule-based diagnosis.

**Check `results/evaluation_report.json` (from `python evaluate_models.py`) before quoting any accuracy figure.** Only the cold-start model has evidence of generalisation.

## Quick start

```bash
cd ml-integration
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt

gunicorn --bind :5000 --workers 1 --threads 2 predictor_service:app   # as in Docker
python -m pytest tests                                                  # 57 tests
```

Docker:
```bash
docker build -t rootlens-ml .
docker run -p 5000:5000 rootlens-ml
```

`requirements.txt` pins scikit-learn to the version the models were pickled with. Pickles are not portable across scikit-learn versions: change the pin, retrain.

## Models

| Category | Sub-causes | Samples | LOOCV accuracy (95% CI) | Status |
|---|---|---|---|---|
| Cold start | `image_pull_latency`, `registry_timeout`, `init_container_delay`, `readiness_probe_failure`, `container_runtime_slow` | 47 | 89.4% (77.4–95.4%) | Usable; weakest on `registry_timeout` (60% recall) |
| Scheduling | `insufficient_resources`, `node_affinity_mismatch`, `taint_conflict`, `resource_quota_exceeded`, `pdb_violation` | 50 | 100% (92.9–100%) | Classes separable by design; not evidence of generalisation |
| Metric propagation | `keda_polling_delay`, `metrics_server_lag`, `hpa_sync_delay`, `prometheus_scrape_gap` | 40 | 100% (91.2–100%) | Experimental; 3 of 4 classes were not actually induced |

Reproduce with `python evaluate_models.py --json results/evaluation_report.json`. It reports leave-one-out accuracy with Wilson intervals, macro-F1, per-class recall, a majority-class baseline, a permutation test, and warnings for constant or label-identifying features. The service reads that file and returns each model's figures and caveat as `model_quality`.

## API

### `GET /health`

`200 {"status": "ok", "models_loaded": 3, "models_total": 3, ...}`, or `503` if no model loaded.

### `GET /explainers/status`

Which explainers loaded, and each one's `model_quality`.

### `POST /explain/cold-start` · `/explain/scheduling` · `/explain/metric-propagation`

Body: `{"metrics": {<feature>: <number>, ...}}`. Missing features take the default the training data used; unknown keys are ignored. Non-numeric values return `400`.

| Explainer | Features |
|---|---|
| Cold start | `image_pull_duration_seconds`, `image_pull_errors`, `is_first_pull_on_node`, `image_size_estimate_mb`, `init_container_count`, `init_container_duration_seconds`, `readiness_probe_failures`, `readiness_probe_period_seconds`, `readiness_probe_timeout_seconds`, `container_create_duration_seconds`, `total_cold_start_seconds` (ratios are derived) |
| Scheduling | `scheduling_duration_seconds`, `scheduling_attempts`, `has_node_selector`, `has_node_affinity`, `has_tolerations`, `pod_priority`, `cpu_request_millicores`, `memory_request_mb`, `node_count_in_cluster`, `available_cpu_millicores` (pressure score is derived) |
| Metric propagation | `metric_lag_seconds`, `keda_polling_interval_seconds`, `keda_cooldown_period_seconds`, `trigger_threshold`, `time_since_last_scale_seconds`, `queue_depth_at_lag`, `desired_vs_current_gap`, `hpa_sync_period_seconds` (ratios are derived) |

The Go side builds these in `pkg/ml/router.go` from the collected pod spec, pod status, Kubernetes events and KEDA configuration, using the same definitions as `data-collection/convert_*_features.py`.

Response:

```json
{
  "success": true,
  "sub_cause": "image_pull_latency",
  "confidence": 0.82,
  "probabilities": { "image_pull_latency": 0.82, "registry_timeout": 0.11, "...": 0.07 },
  "explanation": {
    "top_features": [{ "feature": "image_size_estimate_mb", "value": 850.0, "importance": 0.11 }],
    "summary": "Most influential feature: image_size_estimate_mb = 850.00"
  },
  "recommendations": ["..."],
  "model_quality": { "loocv_accuracy": 0.894, "loocv_accuracy_95ci": [0.774, 0.954], "n_samples": 47, "note": "..." }
}
```

`top_features` ranks the model's global feature importances and shows this request's value for each. It is not a per-prediction attribution (such as SHAP).

Errors: `400` malformed body or metrics, `405` wrong method, `503` explainer not loaded, `500` unexpected failure (logged).

## How the API uses the result

- Final confidence = `rule_weight × rule confidence + ml_weight × ML confidence` (default 0.6 / 0.4, set with `ML_RULE_WEIGHT` / `ML_WEIGHT`).
- Below 0.5 ML confidence the sub-cause is reported as `undetermined` (`method_agreement: "explainer_fallback"`) and no targeted recommendations are given.
- Service unreachable: `sub_cause: "ml_unavailable"`, and final confidence = rule confidence.

## Retraining

```bash
python train_cold_start_explainer.py
python train_scheduling_explainer.py
python train_metric_propagation_explainer.py
python evaluate_models.py --json results/evaluation_report.json
```

Features come from `data/<category>/`, generated by `data-collection/convert_*_features.py` from the raw experiment records.

## Configuration

| Env var | Default | Description |
|---|---|---|
| `PORT` | `5000` | Listening port (dev server; gunicorn uses `--bind`) |
| `FLASK_DEBUG` | `false` | Flask debug mode (dev server only) |
