package atlas

import (
	"math"

	"scry/internal/srs"
)

const intervals = 120
const maxTraces = 18
const day = 86400

type Review struct {
	At        int64
	Stability float64
	Verdict   string
}

type Trace struct {
	ID, Topic, Concept int64
	Name, Prompt       string
	Events             []Review
	Truncated          bool
	Unreviewed         bool
}

// Samples aggregate every eligible card. Only a bounded set of individual
// traces crosses the wire. An unknown transition ends the previous curve.
type History struct {
	Start, End                         int64
	Arrivals, Reviews, Count           [intervals + 1]int
	Sum                                [intervals + 1]float64
	Density                            [intervals + 1][40]int
	Traces                             []Trace
	Missing                            int
	Names                              [intervals + 1][]string
	TotalTraces, TracePage, TracePages int
}

func newHistory(days int, created, now int64) *History {
	start := created
	if days == 7 || days == 30 {
		start = now - int64(days)*day
	}
	return &History{Start: min(start, now-1), End: now}
}
func (h *History) bin(at int64) int {
	return int(math.Round(float64(at-h.Start) * intervals / float64(h.End-h.Start)))
}
func (h *History) addArrival(at int64, name string) {
	if at >= h.Start && at <= h.End {
		i := h.bin(at)
		h.Arrivals[i]++
		if len(h.Names[i]) < 3 {
			h.Names[i] = append(h.Names[i], name)
		}
	}
}

// Add takes a single card's chronologically ordered direct reviews. Weight
// is one in a private library. Example cohorts may share a review history.
func (h *History) Add(t Trace, weight int) {
	if len(t.Events) == 0 {
		return
	}
	j := -1
	valid := false
	for i := range h.Count {
		at := h.Start + int64(i)*(h.End-h.Start)/intervals
		for j+1 < len(t.Events) && t.Events[j+1].At <= at {
			j++
		}
		if j < 0 || t.Events[j].Stability <= 0 {
			continue
		}
		valid = true
		r := srs.Retrievability(float64(at-t.Events[j].At)/day, t.Events[j].Stability)
		h.Sum[i] += r * float64(weight)
		h.Count[i] += weight
		h.Density[i][min(39, int(r*40))] += weight
	}
	first := 0
	for i, v := range t.Events {
		if v.At <= h.Start {
			first = i
		}
		if v.At >= h.Start && v.At <= h.End && v.Verdict != "" {
			h.Reviews[h.bin(v.At)] += weight
		}
		if v.Stability <= 0 && v.At >= h.Start && v.At <= h.End {
			h.Missing += weight
		}
	}
	if !valid {
		return
	}
	h.collect(t, first)
}

// WithoutEstimate is only used for an explicit request for today's gaps.
// Apply the same page bound as a chart without inventing any review events.
func (h *History) WithoutEstimate(t Trace) {
	h.collect(t, 0)
}

func (h *History) collect(t Trace, first int) {
	h.TotalTraces++
	h.TracePages = (h.TotalTraces + maxTraces - 1) / maxTraces
	if h.TracePages == h.TracePage || (h.TracePage == 0 && h.TracePages == 1) {
		if len(t.Events)-first > 128 {
			t.Truncated = true
			first = len(t.Events) - 128
		}
		t.Events = append([]Review(nil), t.Events[first:]...)
		h.Traces = append(h.Traces, t)
	}
}
