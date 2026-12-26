package types

// SubCauseExplanation contains feature importance for sub-cause prediction
type SubCauseExplanation struct {
	TopFeatures []FeatureContribution `json:"top_features"`
	Summary     string                `json:"summary"`
}

// FeatureContribution represents a feature's contribution to the sub-cause prediction.
// Importance is the RandomForest global feature importance (impurity-based, sums to 1.0).
type FeatureContribution struct {
	Feature    string  `json:"feature"`
	Value      float64 `json:"value"`
	Importance float64 `json:"importance"`
}

// ModelQuality describes how far a sub-cause model can be trusted: its
// cross-validated accuracy on the training data and known limitations.
type ModelQuality struct {
	LOOCVAccuracy     float64   `json:"loocv_accuracy,omitempty"`
	LOOCVAccuracy95CI []float64 `json:"loocv_accuracy_95ci,omitempty"`
	NSamples          int       `json:"n_samples,omitempty"`
	Note              string    `json:"note,omitempty"`
}
