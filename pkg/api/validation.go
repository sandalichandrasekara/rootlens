package api

import (
	"fmt"
)

// ValidationError represents a validation error
type ValidationError struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

// MaxMessageSizeBytes caps a single generated message at 1 MiB. The previous
// 10 MB cap with 10000 messages allowed ~100 GB in one request.
const MaxMessageSizeBytes = 1 << 20

// ValidateWorkloadRequest validates the workload generation request
func ValidateWorkloadRequest(req *WorkloadRequest) []ValidationError {
	var errors []ValidationError

	if req.Count <= 0 {
		errors = append(errors, ValidationError{
			Field:   "count",
			Message: "count must be greater than 0",
		})
	}
	if req.Count > 10000 {
		errors = append(errors, ValidationError{
			Field:   "count",
			Message: "count must not exceed 10000 to prevent DoS",
		})
	}

	if req.Size <= 0 {
		errors = append(errors, ValidationError{
			Field:   "size",
			Message: "size must be greater than 0 bytes",
		})
	}
	if req.Size > MaxMessageSizeBytes {
		errors = append(errors, ValidationError{
			Field:   "size",
			Message: fmt.Sprintf("size must not exceed %d bytes", MaxMessageSizeBytes),
		})
	}

	if req.Mode != "" && req.Mode != "spike" && req.Mode != "sustained" {
		errors = append(errors, ValidationError{
			Field:   "mode",
			Message: fmt.Sprintf("mode must be 'spike' or 'sustained', got '%s'", req.Mode),
		})
	}

	return errors
}

// ValidateTestRCARequest validates the test RCA request
func ValidateTestRCARequest(req *TestRCARequest) []ValidationError {
	var errors []ValidationError

	if req.ColdStartDelayMs < 0 {
		errors = append(errors, ValidationError{
			Field:   "cold_start_delay_ms",
			Message: "cold start delay cannot be negative",
		})
	}
	if req.ColdStartDelayMs > 60000 {
		errors = append(errors, ValidationError{
			Field:   "cold_start_delay_ms",
			Message: "cold start delay cannot exceed 60000ms",
		})
	}

	if req.SchedulingDelayMs < 0 {
		errors = append(errors, ValidationError{
			Field:   "scheduling_delay_ms",
			Message: "scheduling delay cannot be negative",
		})
	}
	if req.SchedulingDelayMs > 30000 {
		errors = append(errors, ValidationError{
			Field:   "scheduling_delay_ms",
			Message: "scheduling delay cannot exceed 30000ms",
		})
	}

	if req.MetricLagMs < 0 {
		errors = append(errors, ValidationError{
			Field:   "metric_lag_ms",
			Message: "metric lag cannot be negative",
		})
	}
	if req.MetricLagMs > 30000 {
		errors = append(errors, ValidationError{
			Field:   "metric_lag_ms",
			Message: "metric lag cannot exceed 30000ms",
		})
	}

	if req.QueueDepth < 0 {
		errors = append(errors, ValidationError{
			Field:   "queue_depth",
			Message: "queue depth cannot be negative",
		})
	}
	if req.QueueDepth > 1000000 {
		errors = append(errors, ValidationError{
			Field:   "queue_depth",
			Message: "queue depth cannot exceed 1000000",
		})
	}

	if req.CurrentReplicas < 0 {
		errors = append(errors, ValidationError{
			Field:   "current_replicas",
			Message: "current replicas cannot be negative",
		})
	}
	if req.CurrentReplicas > 100 {
		errors = append(errors, ValidationError{
			Field:   "current_replicas",
			Message: "current replicas cannot exceed 100",
		})
	}

	if req.DesiredReplicas < 0 {
		errors = append(errors, ValidationError{
			Field:   "desired_replicas",
			Message: "desired replicas cannot be negative",
		})
	}
	if req.DesiredReplicas > 100 {
		errors = append(errors, ValidationError{
			Field:   "desired_replicas",
			Message: "desired replicas cannot exceed 100",
		})
	}

	if req.MessageRate < 0 {
		errors = append(errors, ValidationError{
			Field:   "message_rate",
			Message: "message rate cannot be negative",
		})
	}
	if req.MessageRate > 100000 {
		errors = append(errors, ValidationError{
			Field:   "message_rate",
			Message: "message rate cannot exceed 100000",
		})
	}

	if req.ConsumerCount < 0 {
		errors = append(errors, ValidationError{
			Field:   "consumer_count",
			Message: "consumer count cannot be negative",
		})
	}
	if req.ConsumerCount > 1000 {
		errors = append(errors, ValidationError{
			Field:   "consumer_count",
			Message: "consumer count cannot exceed 1000",
		})
	}

	return errors
}
