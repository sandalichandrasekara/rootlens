"""
Tests for the Flask explainer service: request validation, response shape and
model-quality metadata.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

pytest.importorskip("sklearn", reason="scikit-learn not installed")
pytest.importorskip("flask", reason="flask not installed")

import predictor_service  # noqa: E402

COLD_START_METRICS = {
    "image_pull_duration_seconds": 50.0,
    "is_first_pull_on_node": 1,
    "image_size_estimate_mb": 200,
    "container_create_duration_seconds": 52.0,
    "total_cold_start_seconds": 53.0,
}


@pytest.fixture
def client():
    if not predictor_service.EXPLAINERS:
        pytest.skip("no trained models available")
    return predictor_service.app.test_client()


def test_health_reports_loaded_models(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.get_json()["models_loaded"] == 3


@pytest.mark.parametrize("endpoint", ["/explain/cold-start", "/explain/scheduling", "/explain/metric-propagation"])
def test_explain_returns_valid_distribution(client, endpoint):
    resp = client.post(endpoint, json={"metrics": COLD_START_METRICS})
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["success"] is True
    assert body["sub_cause"] in body["probabilities"]
    assert abs(sum(body["probabilities"].values()) - 1.0) < 1e-6
    assert body["confidence"] == pytest.approx(max(body["probabilities"].values()))
    assert len(body["explanation"]["top_features"]) == 5
    assert body["recommendations"]
    assert body["model_quality"]["note"]


@pytest.mark.parametrize("payload", [None, [], {"metrics": None}, {"metrics": [1, 2]}, {"other": {}}])
def test_explain_rejects_malformed_bodies(client, payload):
    resp = client.post("/explain/cold-start", json=payload)
    assert resp.status_code == 400
    assert resp.get_json()["success"] is False


@pytest.mark.parametrize("value", ["abc", None, [1]])
def test_explain_rejects_non_numeric_metrics(client, value):
    resp = client.post("/explain/cold-start", json={"metrics": {"image_size_estimate_mb": value}})
    assert resp.status_code == 400
    assert resp.get_json()["success"] is False


def test_non_finite_metrics_are_sanitised(client):
    # Not valid JSON, but Python's encoder emits it; the extractor maps it to 0.
    metrics = dict(COLD_START_METRICS, image_size_estimate_mb=float("nan"))
    resp = client.post("/explain/cold-start", json={"metrics": metrics})
    assert resp.status_code == 200
    sizes = [f["value"] for f in resp.get_json()["explanation"]["top_features"] if f["feature"] == "image_size_estimate_mb"]
    assert sizes in ([], [0.0])


def test_explain_rejects_zero_probe_period(client):
    metrics = dict(COLD_START_METRICS, readiness_probe_period_seconds=0)
    assert client.post("/explain/cold-start", json={"metrics": metrics}).status_code == 400


def test_metric_propagation_accepts_alias_keys(client):
    resp = client.post("/explain/metric-propagation", json={"metrics": {
        "metric_propagation_lag_seconds": 40, "polling_interval_seconds": 30, "queue_depth": 500,
    }})
    assert resp.status_code == 200


def test_explain_ignores_unknown_non_numeric_keys(client):
    metrics = dict(COLD_START_METRICS, image_error_message="pull access denied")
    assert client.post("/explain/cold-start", json={"metrics": metrics}).status_code == 200


def test_explain_rejects_non_json(client):
    resp = client.post("/explain/cold-start", data="metrics=1", content_type="text/plain")
    assert resp.status_code == 400


def test_wrong_method_is_405(client):
    assert client.get("/explain/cold-start").status_code == 405


def test_status_includes_model_quality(client):
    body = client.get("/explainers/status").get_json()
    assert all(body["explainers"].values())
    quality = body["model_quality"]["cold_start"]
    assert 0 < quality["loocv_accuracy"] <= 1
    assert quality["n_samples"] > 0
