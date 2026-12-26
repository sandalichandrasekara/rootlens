package rca

import (
	"sync"
	"time"
)

// BreachTracker records when the queue depth rises above the KEDA trigger
// threshold. That moment is the start of a scale-up: metric propagation lag is
// the time from the breach until KEDA's first new pod is created.
//
// It is fed by periodic queue observations, so the breach time is accurate to
// one polling interval.
type BreachTracker struct {
	mu         sync.Mutex
	observed   bool      // at least one observation has been made
	above      bool      // depth was above threshold at the last observation
	breachedAt time.Time // start of the current or most recent breach
	clearedAt  time.Time // when the most recent breach ended
}

// NewBreachTracker returns an empty tracker.
func NewBreachTracker() *BreachTracker {
	return &BreachTracker{}
}

// Observe records one queue-depth sample taken at time t.
func (b *BreachTracker) Observe(depth, threshold int, t time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()

	above := threshold > 0 && depth > threshold
	switch {
	case !b.observed:
		// If the very first sample is already above threshold, the breach
		// happened before we started watching and its start time is unknown.
		// Leave breachedAt zero rather than record a time that would
		// understate the lag.
		b.observed = true
	case above && !b.above:
		b.breachedAt = t
		b.clearedAt = time.Time{}
	case !above && b.above:
		b.clearedAt = t
	}
	b.above = above
}

// BreachTime returns the start of the breach relevant at time now: the current
// breach, or one that ended within maxAge. It returns the zero time if there is
// none, or if the breach start was not observed.
func (b *BreachTracker) BreachTime(now time.Time, maxAge time.Duration) time.Time {
	b.mu.Lock()
	defer b.mu.Unlock()

	if b.breachedAt.IsZero() {
		return time.Time{}
	}
	if b.above || (!b.clearedAt.IsZero() && now.Sub(b.clearedAt) <= maxAge) {
		return b.breachedAt
	}
	return time.Time{}
}
