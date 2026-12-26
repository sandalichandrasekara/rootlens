package rca

import (
	"testing"
	"time"
)

func TestBreachTracker(t *testing.T) {
	t0 := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	at := func(s int) time.Time { return t0.Add(time.Duration(s) * time.Second) }

	t.Run("records the first above-threshold sample after being below", func(t *testing.T) {
		b := NewBreachTracker()
		b.Observe(10, 50, at(0))
		b.Observe(40, 50, at(2))
		b.Observe(300, 50, at(4))
		b.Observe(500, 50, at(6))
		if got := b.BreachTime(at(8), time.Minute); !got.Equal(at(4)) {
			t.Fatalf("breach time = %v, want %v", got, at(4))
		}
	})

	t.Run("unknown when already above threshold at first observation", func(t *testing.T) {
		b := NewBreachTracker()
		b.Observe(500, 50, at(0))
		if got := b.BreachTime(at(2), time.Minute); !got.IsZero() {
			t.Fatalf("breach time = %v, want zero", got)
		}
	})

	t.Run("kept for maxAge after the queue drains, then forgotten", func(t *testing.T) {
		b := NewBreachTracker()
		b.Observe(0, 50, at(0))
		b.Observe(200, 50, at(2))
		b.Observe(0, 50, at(30))
		if got := b.BreachTime(at(60), time.Minute); !got.Equal(at(2)) {
			t.Fatalf("within maxAge: breach time = %v, want %v", got, at(2))
		}
		if got := b.BreachTime(at(200), time.Minute); !got.IsZero() {
			t.Fatalf("after maxAge: breach time = %v, want zero", got)
		}
	})

	t.Run("a new breach replaces the old one", func(t *testing.T) {
		b := NewBreachTracker()
		b.Observe(0, 50, at(0))
		b.Observe(200, 50, at(2))
		b.Observe(0, 50, at(10))
		b.Observe(100, 50, at(20))
		if got := b.BreachTime(at(21), time.Minute); !got.Equal(at(20)) {
			t.Fatalf("breach time = %v, want %v", got, at(20))
		}
	})
}
