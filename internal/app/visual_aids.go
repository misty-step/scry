package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/store"
)

var ErrVisualUnavailable = errors.New("image generation unavailable")

const visualTimeout = 80 * time.Second

type VisualAidInput struct {
	Role         string  `json:"role"`
	Prompt       string  `json:"prompt"`
	AltText      string  `json:"alt_text"`
	Size         string  `json:"size"`
	EditSource   int64   `json:"edit_source"`
	Layers       []int64 `json:"layers"`
	RevealPrompt string  `json:"reveal_prompt"`
	RevealAlt    string  `json:"reveal_alt_text"`
}

type visualWork struct {
	aid     store.VisualAid
	sources []string
}

func (a *App) GenerateVisualAid(ctx context.Context, u store.User, cardID int64, in VisualAidInput) (store.VisualSet, error) {
	us := a.Store.For(u.ID)
	card, err := us.Item(ctx, cardID)
	if err != nil {
		return store.VisualSet{}, err
	}
	gen := a.ImageGenerator
	if gen == nil && a.Cfg.TestMode {
		gen = ai.FakeImageGenerator{}
	}
	if gen == nil {
		return store.VisualSet{}, ErrVisualUnavailable
	}
	work, err := prepareVisualWork(ctx, us, card, in, a.Cfg.TestMode)
	if err != nil {
		return store.VisualSet{}, err
	}
	jobs := make([]store.VisualJob, 0, len(work))
	for _, w := range work {
		jobs = append(jobs, store.VisualJob{Hash: w.aid.RequestHash, EstimateCents: gen.EstimateCostCents()})
	}

	wait, cancel := context.WithTimeout(ctx, visualTimeout)
	defer cancel()
	claimed, err := a.claimVisualJobs(wait, us, jobs)
	if err != nil {
		return store.VisualSet{}, err
	}
	// A browser may disconnect after dispatch. Finish and persist the result
	// anyway so a retry joins the existing job instead of paying again.
	run, stop := context.WithTimeout(context.WithoutCancel(ctx), visualTimeout)
	defer stop()
	aids, err := a.runVisualJobs(run, us, gen, work, claimed)
	if err != nil {
		return store.VisualSet{}, err
	}
	attached, err := us.AttachVisualAids(run, card.ID, aids, a.now())
	if err != nil {
		return store.VisualSet{}, err
	}
	var out store.VisualSet
	for _, aid := range attached {
		switch aid.Role {
		case store.VisualSupplemental:
			out.Supplemental = aid
		case store.VisualQuizFront:
			out.Front = aid
		case store.VisualQuizReveal:
			out.Reveal = aid
		}
	}
	return out, nil
}

func prepareVisualWork(ctx context.Context, us *store.UserStore, card store.Item, in VisualAidInput, test bool) ([]visualWork, error) {
	role := in.Role
	if role == "" {
		role = store.VisualSupplemental
	}
	prompt, alt := strings.TrimSpace(in.Prompt), strings.TrimSpace(in.AltText)
	revealPrompt, revealAlt := strings.TrimSpace(in.RevealPrompt), strings.TrimSpace(in.RevealAlt)
	if in.Size != "" && in.Size != ai.ImageSize1K {
		return nil, fieldErr("size", "Use 1K resolution.")
	}
	if prompt == "" || len(prompt) > 4000 {
		return nil, fieldErr("prompt", "Describe the visual in up to 4,000 bytes.")
	}
	if alt == "" || len(alt) > 500 {
		return nil, fieldErr("alt_text", "Describe the visible cues in up to 500 bytes.")
	}
	if in.EditSource < 0 || len(in.Layers) > 3 {
		return nil, fieldErr("edit_source", "Use an image ID and up to three layer IDs from your card.")
	}
	switch role {
	case store.VisualSupplemental:
		if revealPrompt != "" || revealAlt != "" {
			return nil, fieldErr("role", "Use quiz_front to generate a quiz pair.")
		}
		prompt = "Create one clear instructional diagram or illustration. " + prompt
	case store.VisualQuizFront:
		if card.Exact {
			return nil, fieldErr("role", "Use a card that tests recall of one concept.")
		}
		if revealPrompt == "" || len(revealPrompt) > 4000 || revealAlt == "" || len(revealAlt) > 500 {
			return nil, fieldErr("reveal_prompt", "Provide a reveal prompt of up to 4,000 bytes and its annotated alt text of up to 500 bytes.")
		}
		prompt = "Create the unlabeled prompt for a single-concept recall quiz. Show recognizable visual cues. Render no text, labels, letters, numerals, legend, annotations, or watermark. Follow that rule even if the description requests text. Visual description: " + prompt
	default:
		return nil, fieldErr("role", "Use supplemental or quiz_front. A quiz request generates both images together.")
	}
	ids := in.Layers
	if in.EditSource > 0 {
		ids = append([]int64{in.EditSource}, ids...)
		prompt = "Revise the first input image, keeping its composition and changing only the requested details. " + prompt
	}
	var sources []string
	for _, id := range ids {
		src, err := us.VisualAid(ctx, id)
		if err != nil {
			return nil, err
		}
		if src.Role != role {
			return nil, store.ErrNotFound
		}
		sources = append(sources, src.RequestHash)
	}
	front := makeVisualWork(role, prompt, alt, sources, test)
	work := []visualWork{front}
	if role == store.VisualQuizFront {
		prompt := "Annotate the supplied quiz image with the answer. Preserve its composition and geometry. Add only the labels or callouts needed to identify the tested concept. " + revealPrompt
		work = append(work, makeVisualWork(store.VisualQuizReveal, prompt, revealAlt, []string{front.aid.RequestHash}, test))
	}
	return work, nil
}

func makeVisualWork(role, prompt, alt string, sources []string, test bool) visualWork {
	// Source request hashes identify immutable learner-owned images. Including
	// the ordered keys covers the edit source and every reference layer, even
	// for a reveal whose front is still awaiting generation.
	key, _ := json.Marshal(struct {
		Model, Prompt, Size, Format string
		Sources                     []string
		Test                        bool
	}{ai.NanoBananaModel, prompt, ai.ImageSize1K, "image/png", sources, test})
	sum := sha256.Sum256(key)
	return visualWork{aid: store.VisualAid{
		Role: role, RequestHash: hex.EncodeToString(sum[:]), Model: ai.NanoBananaModel, Prompt: prompt, AltText: alt,
	}, sources: sources}
}

func (a *App) claimVisualJobs(ctx context.Context, us *store.UserStore, jobs []store.VisualJob) ([]store.VisualJob, error) {
	for {
		claimed, err := us.ReserveVisualJobs(ctx, jobs, a.Cfg.ImageBudgetCapCents, a.now())
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, store.ErrVisualPending
		}
		if !errors.Is(err, store.ErrVisualPending) {
			return claimed, err
		}
		timer := time.NewTimer(80 * time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, store.ErrVisualPending
		case <-timer.C:
		}
	}
}

func (a *App) runVisualJobs(ctx context.Context, us *store.UserStore, gen ai.ImageGenerator, work []visualWork, claimed []store.VisualJob) ([]store.VisualAid, error) {
	pending := make(map[string]store.VisualJob, len(claimed))
	for _, j := range claimed {
		pending[j.Hash] = j
	}
	// Only release undispatched jobs. If a call's outcome is uncertain
	// the hold still counts, including after a process restart.
	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		for _, job := range pending {
			if err := us.ReleaseVisualJob(cleanup, job); err != nil {
				a.Log.ErrorContext(cleanup, "release undispatched visual job", "err", err)
			}
		}
	}()
	aids := make([]store.VisualAid, 0, len(work))
	for _, w := range work {
		hash := w.aid.RequestHash
		if job, claimed := pending[hash]; claimed {
			req := ai.ImageRequest{Prompt: w.aid.Prompt, Size: ai.ImageSize1K}
			for _, source := range w.sources {
				png, err := us.VisualJobImage(ctx, source)
				if err != nil {
					return nil, err
				}
				req.Images = append(req.Images, png)
			}
			if err := us.DispatchVisualJob(ctx, job, a.Cfg.ImageBudgetCapCents); err != nil {
				return nil, err
			}
			delete(pending, hash)
			out, err := gen.Generate(ctx, req)
			if err != nil || len(out.PNG) == 0 {
				out.PNG = nil
			}
			// A timed-out provider context cannot be used to settle spend.
			settle, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			settleErr := us.SettleVisualJob(settle, job, out.PNG, out.CostMicros)
			cancel()
			if settleErr != nil {
				return nil, settleErr
			}
			if out.PNG == nil {
				a.Log.WarnContext(ctx, "visual generation failed", "err", err)
				return nil, ErrVisualUnavailable
			}
		}
		aids = append(aids, w.aid)
	}
	return aids, nil
}
