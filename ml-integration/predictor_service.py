"""
ML Explainer Service

Classifies the sub-cause of a scaling delay once the Go rule engine has
picked the category.

Endpoints:
- POST /explain/cold-start           Sub-cause for pod cold start delays
- POST /explain/scheduling           Sub-cause for scheduling delays
- POST /explain/metric-propagation   Sub-cause for metric propagation lag
- GET  /explainers/status            Loaded models and their measured accuracy
- GET  /health                       Ready once at least one model is loaded

Request body for /explain/*: {"metrics": {<feature name>: <number>, ...}}
"""

import json
import logging
import os
import pickle
import traceback
from typing import Any, Dict, Optional

import numpy as np
from flask import Flask, jsonify, request

from features.cold_start_features import ColdStartFeatureExtractor, COLD_START_FEATURES
from features.metric_propagation_features import MetricPropagationFeatureExtractor, METRIC_PROPAGATION_FEATURES
from features.scheduling_features import SchedulingFeatureExtractor, SCHEDULING_FEATURES

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
EXPLAINERS_DIR = os.path.join(SCRIPT_DIR, "results", "explainers")
EVALUATION_REPORT = os.path.join(SCRIPT_DIR, "results", "evaluation_report.json")

# Known limits of each model's training data (see results/evaluation_report.json).
# Returned with every prediction so clients can show how far to trust it.
MODEL_NOTES = {
    "cold_start": (
        "Trained on fault-injection runs from a single-node Minikube cluster. "
        "Weakest on registry_timeout."
    ),
    "scheduling": (
        "Classes were cleanly separated by experiment design (each used one fixed pod spec), "
        "so the 100% cross-validated accuracy does not show generalisation."
    ),
    "metric_propagation": (
        "Experimental: three of the four sub-causes were not actually induced during data "
        "collection. Treat the sub-cause as a hint, not a diagnosis."
    ),
}

app = Flask(__name__)


class InvalidMetrics(ValueError):
    """A request's metrics cannot be turned into a valid feature vector (HTTP 400)."""


class ExplainerModel:
    """A category-specific Random Forest with its scaler, label encoder and feature extractor."""

    def __init__(self, key: str, extractor, feature_names: list, name: str, quality: Optional[dict]):
        self.key = key
        self.name = name
        self.extractor = extractor
        self.feature_names = feature_names
        self.model = self._load(f"{key}_explainer.pkl")
        self.scaler = self._load(f"{key}_scaler.pkl")
        self.label_encoder = self._load(f"{key}_label_encoder.pkl")
        self.quality = quality
        if self.model.n_features_in_ != len(feature_names):
            raise ValueError(
                f"{name} model expects {self.model.n_features_in_} features, extractor produces {len(feature_names)}")
        logger.info("Loaded %s explainer", name)

    @staticmethod
    def _load(filename: str):
        with open(os.path.join(EXPLAINERS_DIR, filename), "rb") as f:
            return pickle.load(f)

    def features(self, metrics: Dict[str, Any]) -> np.ndarray:
        """Feature vector for a request. Keys the extractor does not read are
        ignored; the extractor maps NaN/Inf to 0."""
        try:
            return self.extractor.extract(metrics)
        except (TypeError, ValueError, ZeroDivisionError) as e:
            raise InvalidMetrics(f"Metrics used by the {self.name} model must be numbers ({e})") from e

    def explain(self, metrics: Dict[str, Any]) -> Dict[str, Any]:
        features = self.features(metrics)
        features_scaled = self.scaler.transform(features.reshape(1, -1))
        probabilities = self.model.predict_proba(features_scaled)[0]
        best = int(np.argmax(probabilities))
        sub_cause = str(self.label_encoder.inverse_transform([best])[0])

        return {
            "success": True,
            "sub_cause": sub_cause,
            "confidence": float(probabilities[best]),
            "probabilities": {
                str(cause): float(probabilities[i]) for i, cause in enumerate(self.label_encoder.classes_)
            },
            "explanation": self._explanation(features),
            "recommendations": self.extractor.get_recommendations(sub_cause),
            "model_quality": self.quality_summary(),
        }

    def _explanation(self, features: np.ndarray) -> Dict[str, Any]:
        """Top features by the model's global importance, with this request's values."""
        contributions = sorted(
            (
                {"feature": name, "value": float(value), "importance": float(importance)}
                for name, value, importance in zip(self.feature_names, features, self.model.feature_importances_)
            ),
            key=lambda c: c["importance"],
            reverse=True,
        )[:5]
        top = contributions[0]
        return {
            "top_features": contributions,
            "summary": f"Most influential feature: {top['feature']} = {top['value']:.2f}",
        }

    def quality_summary(self) -> Dict[str, Any]:
        summary = {"note": MODEL_NOTES.get(self.key, "")}
        if self.quality:
            summary.update({
                "loocv_accuracy": self.quality["loocv_accuracy"],
                "loocv_accuracy_95ci": self.quality["loocv_accuracy_95ci"],
                "n_samples": self.quality["n_samples"],
            })
        return summary


def _load_quality() -> Dict[str, dict]:
    try:
        with open(EVALUATION_REPORT) as f:
            return {r["category"]: r for r in json.load(f)}
    except (OSError, ValueError, KeyError) as e:
        logger.warning("Model evaluation report not available (%s); model_quality will omit accuracy", e)
        return {}


def load_explainers() -> Dict[str, ExplainerModel]:
    quality = _load_quality()
    specs = [
        ("cold_start", ColdStartFeatureExtractor(), COLD_START_FEATURES, "Cold Start"),
        ("scheduling", SchedulingFeatureExtractor(), SCHEDULING_FEATURES, "Scheduling"),
        ("metric_propagation", MetricPropagationFeatureExtractor(), METRIC_PROPAGATION_FEATURES, "Metric Propagation"),
    ]
    loaded = {}
    for key, extractor, features, name in specs:
        try:
            loaded[key] = ExplainerModel(key, extractor, features, name, quality.get(key))
        except Exception as e:  # a missing or incompatible model must not stop the others
            logger.error("%s explainer not available: %s", name, e)
    logger.info("Loaded %d/%d explainer models", len(loaded), len(specs))
    return loaded


EXPLAINERS = load_explainers()


def _explain(key: str):
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("metrics"), dict):
        return jsonify({"success": False, "error": "Body must be JSON with a 'metrics' object"}), 400

    explainer = EXPLAINERS.get(key)
    if explainer is None:
        return jsonify({"success": False, "error": f"{key} explainer not loaded"}), 503

    try:
        return jsonify(explainer.explain(data["metrics"])), 200
    except InvalidMetrics as e:
        return jsonify({"success": False, "error": str(e)}), 400
    except Exception:
        logger.error("%s explanation failed:\n%s", explainer.name, traceback.format_exc())
        return jsonify({"success": False, "error": "Explanation failed"}), 500


@app.route("/explain/cold-start", methods=["POST"])
def explain_cold_start():
    return _explain("cold_start")


@app.route("/explain/scheduling", methods=["POST"])
def explain_scheduling():
    return _explain("scheduling")


@app.route("/explain/metric-propagation", methods=["POST"])
def explain_metric_propagation():
    return _explain("metric_propagation")


@app.route("/health", methods=["GET"])
def health():
    ready = len(EXPLAINERS) > 0
    return jsonify({
        "status": "ok" if ready else "unavailable",
        "service": "ml-explainer",
        "models_loaded": len(EXPLAINERS),
        "models_total": 3,
    }), 200 if ready else 503


@app.route("/explainers/status", methods=["GET"])
def explainers_status():
    return jsonify({
        "success": True,
        "explainers": {key: key in EXPLAINERS for key in ("cold_start", "scheduling", "metric_propagation")},
        "model_quality": {key: e.quality_summary() for key, e in EXPLAINERS.items()},
    }), 200


@app.errorhandler(404)
def not_found(_error):
    return jsonify({"success": False, "error": "Endpoint not found"}), 404


@app.errorhandler(405)
def method_not_allowed(_error):
    return jsonify({"success": False, "error": "Method not allowed"}), 405


if __name__ == "__main__":
    port = int(os.getenv("PORT", os.getenv("FLASK_PORT", "5000")))
    debug = os.getenv("FLASK_DEBUG", "false").lower() == "true"
    logger.info("Starting ML Explainer Service on port %d", port)
    app.run(host="0.0.0.0", port=port, debug=debug, threaded=True)
