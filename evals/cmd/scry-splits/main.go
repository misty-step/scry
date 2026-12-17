// Command scry-splits screens the starter shelf or authorized conceptual
// cards on stdin. No database driver or mutation capability. Output is private.
// Requires an explicit ceiling in microdollars for the configured adapter.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"sync"
	"sync/atomic"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/repair"
	"scry/internal/starter"
)

type record struct {
	Ref      string        `json:"ref"`
	Original repair.Card   `json:"original"`
	State    string        `json:"state"`
	Proposal *repair.Split `json:"proposal,omitempty"`
}

func main() {
	ceiling := flag.Int64("ceiling", 0, "maximum total microdollars")
	stdin := flag.Bool("stdin", false, "read newline-delimited ref and original objects")
	flag.Parse()
	model := ai.DefaultOpenRouterExplainModel
	c, err := ai.NewClaudeWithRouter("", os.Getenv("OPENROUTER_API_KEY"), "", model)
	if err != nil || c == nil || !c.OpenRouter || *ceiling <= 0 {
		panic("requires OPENROUTER_API_KEY and -ceiling")
	}
	var rows []record
	if *stdin {
		d := json.NewDecoder(os.Stdin)
		d.DisallowUnknownFields()
		for {
			var r record
			err := d.Decode(&r)
			if err == io.EOF {
				break
			}
			if err != nil || r.Original.Question == "" || r.Original.Answer == "" || r.State != "" || r.Proposal != nil {
				panic("invalid input")
			}
			rows = append(rows, r)
		}
	} else {
		for _, s := range starter.All() {
			for i, g := range s.Ideas {
				for j, v := range g.Items {
					rows = append(rows, record{Ref: fmt.Sprintf("%s/%d/%d", s.Slug, i+1, j+1), Original: repair.Card{Question: v.Q, Answer: v.A}})
				}
			}
		}
	}
	var held atomic.Int64
	allow := func(in, out int64) bool {
		cost := app.BudgetMicros(model, in, out)
		if held.Add(cost) > *ceiling {
			held.Add(-cost)
			return false
		}
		return true
	}
	parallel := func(n int, do func(int)) {
		var wg sync.WaitGroup
		for worker := range 4 {
			wg.Go(func() {
				for i := worker; i < n; i += 4 {
					do(i)
				}
			})
		}
		wg.Wait()
	}
	ctx := context.Background()
	var groups [][]record
	for tail := rows; len(tail) > 0; {
		n := min(15, len(tail))
		for n > 1 {
			b, _ := json.Marshal(tail[:n])
			if len(b) < 14300 {
				break
			}
			n /= 2
		}
		groups = append(groups, tail[:n])
		tail = tail[n:]
	}
	parallel(len(groups), func(i int) {
		g := groups[i]
		cards := make([]repair.Card, len(g))
		for j, r := range g {
			cards[j] = r.Original
			g[j].State = "unexamined"
		}
		for range 2 {
			if !allow(ai.ScreenInput, ai.ScreenTokens) {
				return
			}
			hits, _, err := c.ScreenSplits(ctx, cards)
			if err != nil {
				continue
			}
			for j, h := range hits {
				g[j].State = "screened"
				if h {
					g[j].State = "candidate"
				}
			}
			return
		}
	})
	fmt.Fprintln(os.Stderr, "screened batches", len(groups), "ceiling used", held.Load())
	parallel(len(rows), func(i int) {
		r := &rows[i]
		if r.State != "candidate" || !allow(ai.SplitDraftInput, ai.SplitDraftTokens) {
			return
		}
		p, _, err := c.DraftSplit(ctx, r.Original)
		if err != nil {
			r.State = "draft_error"
			return
		}
		if p == (repair.Split{}) {
			r.State = "abstain"
			return
		}
		if !allow(ai.SplitReviewInput, ai.SplitReviewTokens) {
			return
		}
		v, _, err := c.CheckSplit(ctx, r.Original, p)
		if err != nil {
			r.State = "check_error"
			return
		}
		r.State = v
		if v != "reject" {
			r.Proposal = &p
		}
	})
	counts := map[string]int{}
	enc := json.NewEncoder(os.Stdout)
	for _, r := range rows {
		counts[r.State]++
		if err := enc.Encode(r); err != nil {
			panic(err)
		}
	}
	fmt.Fprintln(os.Stderr, len(rows), counts, "maximum microdollars", held.Load())
	if counts["unexamined"]+counts["candidate"]+counts["draft_error"]+counts["check_error"] > 0 {
		os.Exit(1)
	}
}
