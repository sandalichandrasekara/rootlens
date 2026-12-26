"""
Hybrid vs Rule-Only vs ML-Only Confidence Comparison

Compares three ways of scoring confidence in the sub-cause diagnosis:

  1. Rule-only   - the rule engine's confidence for the category
  2. ML-only     - the explainer's top class probability
  3. Hybrid      - 0.6 * rule_confidence + 0.4 * ml_confidence (pkg/rca/engine.go)

The rule engine's confidence is a constant per category (0.85 cold start,
0.80 scheduling, 0.75 metric propagation when the delay is above threshold;
see classifyRootCause). It does not depend on whether the ML sub-cause is
right. An earlier version of this script set rule confidence to 0.85 when the
ML prediction was correct and 0.65 when it was wrong, which used the answer to
build the score and made the rule and hybrid strategies look better calibrated
than they can be.

Because rule confidence is constant within a category, the hybrid score is a
linear rescaling of the ML score: it ranks predictions in exactly the same
order, so it cannot separate right from wrong answers any better than ML-only.
It only shifts and compresses the values, which changes calibration (Brier).

Probabilities are out-of-fold (leave-one-out over train+val+test), because
the fixed test sets have only 6-8 samples.

Metrics reported:
  - Mean confidence when the sub-cause is CORRECT / WRONG
  - Gap (correct - wrong): higher = better separation
  - Brier score (lower = better calibrated)

Usage:
    cd ml-integration
    python evaluate_hybrid_comparison.py
"""

import os
import numpy as np
from sklearn.model_selection import LeaveOneOut, cross_val_predict

from evaluate_models import load_all, make_model

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))

# Rule-engine confidence when the dominant delay is above its threshold
# (pkg/rca/engine.go, classifyRootCause).
RULE_CONFIDENCE = {
    'cold_start': 0.85,
    'scheduling': 0.80,
    'metric_propagation': 0.75,
}

HYBRID_RULE_WEIGHT = 0.6
HYBRID_ML_WEIGHT   = 0.4


def evaluate_category(category: str, _model_prefix: str = None):
    """Evaluate the three confidence strategies with out-of-fold predictions."""
    X, y, _ = load_all(category)
    proba = cross_val_predict(make_model(), X, y, cv=LeaveOneOut(), method='predict_proba')
    classes = np.array(sorted(set(y)))
    pred = classes[proba.argmax(axis=1)]
    ml_conf = proba.max(axis=1)
    correct_mask = pred == y

    rule_conf = np.full(len(y), RULE_CONFIDENCE[category])
    hybrid_conf = HYBRID_RULE_WEIGHT * rule_conf + HYBRID_ML_WEIGHT * ml_conf

    def stats(conf, correct):
        mean_correct = conf[correct].mean() if correct.any() else float('nan')
        mean_wrong = conf[~correct].mean() if (~correct).any() else float('nan')
        brier = ((conf - correct.astype(float)) ** 2).mean()
        gap = mean_correct - mean_wrong
        return {'mean_correct': mean_correct, 'mean_wrong': mean_wrong, 'brier': brier, 'gap': gap}

    return {
        'category': category,
        'n': len(y),
        'accuracy': correct_mask.mean(),
        'rule': stats(rule_conf, correct_mask),
        'ml': stats(ml_conf, correct_mask),
        'hybrid': stats(hybrid_conf, correct_mask),
    }


def print_table(results: list):
    """Print a formatted comparison table."""
    print("\n" + "="*72)
    print("CONFIDENCE STRATEGY COMPARISON: Rule-Only vs ML-Only vs Hybrid")
    print("="*72)
    print(f"Weights: Rule={HYBRID_RULE_WEIGHT:.0%}, ML={HYBRID_ML_WEIGHT:.0%}")
    print()

    col_w = 18
    hdr = f"{'Category':<22} {'Strategy':<12} {'Acc':>6} {'Conf(✓)':>9} {'Conf(✗)':>9} {'Gap':>7} {'Brier':>7}"
    print(hdr)
    print("-" * 72)

    strategies = [('Rule-only', 'rule'), ('ML-only', 'ml'), ('Hybrid', 'hybrid')]

    for r in results:
        cat_label = r['category'].replace('_', ' ').title()
        for i, (label, key) in enumerate(strategies):
            s = r[key]
            prefix = f"{cat_label:<22}" if i == 0 else f"{'':22}"
            acc_str = f"{r['accuracy']:.0%}" if i == 0 else ""
            conf_c = f"{s['mean_correct']:.3f}" if not np.isnan(s['mean_correct']) else "  N/A"
            conf_w = f"{s['mean_wrong']:.3f}"   if not np.isnan(s['mean_wrong'])   else "  N/A"
            gap    = f"{s['gap']:+.3f}"          if not np.isnan(s['gap'])          else "  N/A"
            brier  = f"{s['brier']:.4f}"
            print(f"{prefix}{label:<12} {acc_str:>6} {conf_c:>9} {conf_w:>9} {gap:>7} {brier:>7}")
        print()

    # ── Aggregate summary ────
    print("="*72)
    print("AGGREGATE SUMMARY (mean across categories)")
    print("="*72)

    for label, key in strategies:
        gaps   = [r[key]['gap']   for r in results if not np.isnan(r[key]['gap'])]
        briers = [r[key]['brier'] for r in results]
        mean_gap   = np.mean(gaps)   if gaps   else float('nan')
        mean_brier = np.mean(briers) if briers else float('nan')
        print(f"  {label:<12}  Mean Gap: {mean_gap:+.3f}   Mean Brier: {mean_brier:.4f}")

    print()
    print("Interpretation:")
    print("  Gap   = mean confidence when correct - mean confidence when wrong")
    print("          Higher gap → model is more discriminating (good)")
    print("  Brier = mean squared error of confidence vs actual correctness")
    print("          Lower Brier → better calibrated (good)")
    print("="*72)


# Main

CATEGORIES = [
    ('cold_start',         'cold_start'),
    ('scheduling',         'scheduling'),
    ('metric_propagation', 'metric_propagation'),
]


def main():
    print("="*72)
    print("RootLens — Hybrid Confidence Comparison Evaluation")
    print("="*72)

    results = []
    for data_subdir, model_prefix in CATEGORIES:
        try:
            r = evaluate_category(data_subdir, model_prefix)
            results.append(r)
            print(f"  [{model_prefix}] {r['n']} samples (out-of-fold), sub-cause acc={r['accuracy']:.0%}")
        except FileNotFoundError as e:
            print(f"  SKIP [{model_prefix}]: {e}")

    if not results:
        print("\nNo results — run the training scripts first to generate models and test data.")
        return

    print_table(results)


if __name__ == '__main__':
    main()
