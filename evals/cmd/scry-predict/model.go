package main

import (
	"errors"
	"math"
	"time"

	"scry/internal/srs"
)

type report struct {
	FirstHeldOut   time.Time `json:"held_out_starts_utc"`
	Seen           cohort    `json:"seen"`
	First          cohort    `json:"first_attempt"`
	MissingHistory int       `json:"excluded_incomplete_history"`
	Reveals        int       `json:"excluded_reveals"`
	Trial          string    `json:"randomized_30_day_trial"`
}

type cohort struct {
	Train      int         `json:"training_answers"`
	TrainPeers int         `json:"training_answers_with_peer"`
	Beta       float64     `json:"peer_coefficient"`
	All        comparison  `json:"held_out"`
	Peers      *comparison `json:"with_peer,omitempty"`
	Credits    *comparison `json:"with_credit_since_last_direct,omitempty"`
	penalty    [17]float64
}

type comparison struct {
	N        int    `json:"answers"`
	Correct  int    `json:"correct"`
	Baseline *score `json:"baseline"`
	Recorded *score `json:"recorded"`
	Sibling  *score `json:"peer_model"`
}

type score struct {
	Mean    float64 `json:"mean_prediction"`
	LogLoss float64 `json:"log_loss"`
	Brier   float64 `json:"brier"`
	ECE     float64 `json:"ece_10"`
	gaps    [10]float64
}

// Bins are [0,.1), ... [.9,1]. Each bin accumulates the sum of
// predicted minus observed, giving frequency-weighted absolute error.
func (s *score) add(p, y float64, n int) {
	s.Mean += (p - s.Mean) / float64(n)
	s.LogLoss += (loss(p, y) - s.LogLoss) / float64(n)
	s.Brier += ((p-y)*(p-y) - s.Brier) / float64(n)
	s.gaps[min(9, int(p*10))] += p - y
	s.ECE = 0
	for _, gap := range s.gaps {
		s.ECE += math.Abs(gap) / float64(n)
	}
}

func loss(p, y float64) float64 {
	p = min(1-1e-12, max(1e-12, p))
	return -y*math.Log(p) - (1-y)*math.Log1p(-p)
}

func (c *comparison) add(p, recorded, peer, y float64) {
	if c.N == 0 {
		c.Baseline, c.Recorded, c.Sibling = &score{}, &score{}, &score{}
	}
	c.N++
	c.Correct += int(y)
	c.Baseline.add(p, y, c.N)
	c.Recorded.add(recorded, y, c.N)
	c.Sibling.add(peer, y, c.N)
}

// A slope on the log odds can capture interference as well as facilitation.
// Zero restores the baseline exactly. Fit the slope only on the earlier
// prefix, shrinking it toward zero with a unit normal prior.
func adjust(p, x, beta float64) float64 {
	return p / (p + (1-p)*math.Exp(-beta*x))
}

func (c *cohort) train(p, x, y float64) {
	c.Train++
	if x == 0 {
		return
	}
	c.TrainPeers++
	best := math.Inf(1)
	for i := range c.penalty {
		beta := float64(i-8) / 4
		c.penalty[i] += loss(adjust(p, x, beta), y)
		if cost := c.penalty[i] + beta*beta/2; cost < best {
			best, c.Beta = cost, beta
		}
	}
}

func (c *cohort) test(p, recorded, x, y float64, credited bool) {
	peer := adjust(p, x, c.Beta)
	c.All.add(p, recorded, peer, y)
	if x != 0 {
		if c.Peers == nil {
			c.Peers = &comparison{}
		}
		c.Peers.add(p, recorded, peer, y)
	}
	if credited {
		if c.Credits == nil {
			c.Credits = &comparison{}
		}
		c.Credits.add(p, recorded, peer, y)
	}
}

type observation struct {
	target   int64
	surprise float64
	state    srs.State
}

// Two most recent distinct targets suffice for a leave-one-target-out
// query, regardless of concept size. Exclude simultaneous batch answers.
type recent [2]observation

func (r recent) feature(target int64, at time.Time) float64 {
	for _, prev := range r {
		if prev.target != 0 && prev.target != target && prev.state.Last.Before(at) {
			return prev.surprise * prev.state.RetrievabilityAt(at)
		}
	}
	return 0
}

func (r recent) push(o observation) recent {
	if r[0].target != o.target {
		r[1] = r[0]
	}
	r[0] = o
	return r
}

type memory struct {
	direct   srs.State
	recorded float64
	credited bool
}

func evaluate(history []event, split int, groups map[int64]membership) (report, error) {
	out := report{Trial: "unmeasured"}
	cards := make(map[int64]memory)
	concepts := make(map[int64]recent)
	// FSRS defines no prior on an unstudied card. Start with Beta(1,1)
	// and update only on earlier first attempts, freezing at the split.
	firstRight, firstN := 1.0, 2.0
	for i, e := range history {
		at := time.Unix(e.at, 0).UTC()
		m := cards[e.item]
		if e.reps != m.direct.Reps+1 {
			// A pre-topology card lacks its full event history. Its
			// recorded effects on other, complete cards still count.
			out.MissingHistory++
		} else {
			c := &out.First
			p := firstRight / firstN
			recorded := p
			if !m.direct.New() {
				c = &out.Seen
				p = m.direct.RetrievabilityAt(at)
				recorded = srs.Retrievability(at.Sub(m.direct.Last).Hours()/24, m.recorded)
			}
			g := groups[e.item]
			x := concepts[g.concept].feature(g.target, at)
			next, err := srs.NextChecked(m.direct, e.verdict, at)
			if err != nil {
				return out, err
			}
			if e.reveal {
				out.Reveals++
			} else {
				y := 0.0
				if e.verdict == srs.Right {
					y = 1
				}
				if i < split {
					c.train(p, x, y)
					if m.direct.New() {
						firstRight += y
						firstN++
					}
				} else {
					c.test(p, recorded, x, y, m.credited)
				}
				if g.target != 0 {
					concepts[g.concept] = concepts[g.concept].push(observation{g.target, y - p, next})
				}
			}
			cards[e.item] = memory{direct: next, recorded: e.stability}
		}
		for _, b := range e.credits {
			target := cards[b.item]
			target.recorded, target.credited = b.stability, true
			cards[b.item] = target
		}
	}
	if out.First.Train+out.Seen.Train == 0 || out.First.All.N+out.Seen.All.N == 0 {
		return out, errors.New("both periods require eligible direct answers with complete histories")
	}
	return out, nil
}
