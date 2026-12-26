"""
Honest evaluation of the three sub-cause explainers.

The held-out test sets have only 6-8 samples, so a single test-set accuracy
moves in steps of 12-17% and says little. This script pools train, val and
test and reports:

  - Leave-one-out (LOOCV) accuracy and macro-F1, with a 95% Wilson interval
  - Per-class recall and the confusion matrix from the out-of-fold predictions
  - A majority-class baseline and a permutation test (is the score above chance?)
  - Data-quality warnings:
      * features that are constant across the whole dataset (carry no signal)
      * features that are constant inside every class but differ between
        classes. A model can read the label off such a feature, so a high
        score may reflect how the experiment was scripted, not a learnable
        pattern.

The scaler is fitted inside each fold (Pipeline), so there is no leakage from
the held-out sample.

Usage:
    cd ml-integration
    python evaluate_models.py            # prints a report
    python evaluate_models.py --json results/evaluation_report.json
"""

import argparse
import json
import os
import warnings

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import confusion_matrix, f1_score, recall_score
from sklearn.model_selection import LeaveOneOut, StratifiedKFold, cross_val_predict, permutation_test_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

warnings.filterwarnings("ignore")

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(SCRIPT_DIR, "data")
CATEGORIES = ["cold_start", "scheduling", "metric_propagation"]


def make_model():
    # Same hyperparameters as train_*_explainer.py
    return Pipeline([
        ("scaler", StandardScaler()),
        ("model", RandomForestClassifier(
            n_estimators=100, max_depth=8, min_samples_split=3,
            min_samples_leaf=2, random_state=42, n_jobs=-1)),
    ])


def load_all(category):
    X, y = [], []
    for split in ("train", "val", "test"):
        d = np.load(os.path.join(DATA_DIR, category, f"{category}_{split}.npz"), allow_pickle=True)
        X.append(d["features"])
        y.append(d["labels"])
        names = [str(n) for n in d["feature_names"]]
    return np.vstack(X).astype(float), np.concatenate(y).astype(str), names


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def data_quality(X, y, names):
    classes = sorted(set(y))
    constant, label_identifying = [], []
    for j, name in enumerate(names):
        col = X[:, j]
        if np.allclose(col, col[0]):
            constant.append(name)
            continue
        per_class = [np.unique(np.round(col[y == c], 6)) for c in classes]
        if all(len(v) == 1 for v in per_class):
            label_identifying.append(name)
    return constant, label_identifying


def evaluate(category):
    X, y, names = load_all(category)
    classes = sorted(set(y))
    n = len(y)

    pred = cross_val_predict(make_model(), X, y, cv=LeaveOneOut())
    correct = int((pred == y).sum())
    lo, hi = wilson(correct, n)

    # Not LOOCV: on balanced data, leaving one sample out makes its class the
    # minority, so a majority-class baseline scores a misleading 0%.
    baseline = cross_val_predict(DummyClassifier(strategy="most_frequent"), X, y,
                                 cv=StratifiedKFold(5, shuffle=True, random_state=0))
    _, _, p_value = permutation_test_score(
        make_model(), X, y, cv=StratifiedKFold(5, shuffle=True, random_state=0),
        n_permutations=100, random_state=0)

    constant, label_identifying = data_quality(X, y, names)
    importances = make_model().fit(X, y)["model"].feature_importances_
    top = sorted(zip(names, importances), key=lambda t: -t[1])[:5]

    return {
        "category": category,
        "n_samples": n,
        "n_classes": len(classes),
        "loocv_accuracy": correct / n,
        "loocv_accuracy_95ci": [lo, hi],
        "loocv_macro_f1": float(f1_score(y, pred, average="macro")),
        "majority_baseline_accuracy": float((baseline == y).mean()),
        "permutation_p_value": float(p_value),
        "per_class_recall": dict(zip(classes, map(float, recall_score(y, pred, labels=classes, average=None)))),
        "confusion_matrix": {"labels": classes, "matrix": confusion_matrix(y, pred, labels=classes).tolist()},
        "constant_features": constant,
        "label_identifying_features": label_identifying,
        "top_features": [{"name": k, "importance": float(v)} for k, v in top],
    }


def print_report(r):
    lo, hi = r["loocv_accuracy_95ci"]
    print("=" * 72)
    print(f"{r['category']}  ({r['n_samples']} samples, {r['n_classes']} classes)")
    print("=" * 72)
    print(f"  LOOCV accuracy:       {r['loocv_accuracy']:.1%}  (95% CI {lo:.1%} - {hi:.1%})")
    print(f"  LOOCV macro-F1:       {r['loocv_macro_f1']:.3f}")
    print(f"  Majority baseline:    {r['majority_baseline_accuracy']:.1%}")
    print(f"  Permutation p-value:  {r['permutation_p_value']:.3f}")
    print("  Per-class recall:")
    for c, v in r["per_class_recall"].items():
        print(f"    {c:28s} {v:.0%}")
    print("  Top features: " + ", ".join(f"{t['name']} ({t['importance']:.2f})" for t in r["top_features"]))
    if r["constant_features"]:
        print(f"  Constant features (no signal): {', '.join(r['constant_features'])}")
    if r["label_identifying_features"]:
        print("  WARNING - features constant within every class but different between classes:")
        print(f"    {', '.join(r['label_identifying_features'])}")
        print("    The label can be read off these values. Check that they are measured,")
        print("    not set by the experiment script, before trusting the accuracy above.")
    print()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--json", help="also write the results to this JSON file")
    args = parser.parse_args()

    results = [evaluate(c) for c in CATEGORIES]
    for r in results:
        print_report(r)

    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, "w") as f:
            json.dump(results, f, indent=2)
        print(f"Wrote {args.json}")


if __name__ == "__main__":
    main()
