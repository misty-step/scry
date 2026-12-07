package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ReadwiseConcept is one grounded recall target. Key is stable within its archive.
type ReadwiseConcept struct {
	Key, Title, Definition, Prompt, Answer, Evidence string
	BuildsOn                                         []string `yaml:"builds_on"`
}
type ReadwiseArticle struct {
	ID, Title, URL string
	Concepts       []ReadwiseConcept
}

// ImportReadwise resolves all concepts before validating edges, so declarations
// may refer forward. A preview exercises identical writes and rolls them back.
func (u *UserStore) ImportReadwise(ctx context.Context, articles []ReadwiseArticle, now time.Time, preview bool) error {
	rollback := errors.New("preview complete")
	err := u.tx(ctx, func(tx *sql.Tx) error {
		for _, a := range articles {
			ids := map[string]int64{}
			for _, c := range a.Concepts {
				if _, ok := ids[c.Key]; ok {
					return fmt.Errorf("duplicate concept key %q", c.Key)
				}
				origin := "readwise:" + a.ID + "/" + c.Key
				var id int64
				var removed int64
				err := tx.QueryRowContext(ctx, "SELECT id,deleted_at FROM ideas WHERE user_id=? AND origin=?", u.uid, origin).Scan(&id, &removed)
				if errors.Is(err, sql.ErrNoRows) {
					var created bool
					id, created, err = u.ensureIdea(ctx, tx, 0, c.Title, c.Definition, origin, now)
					if err != nil {
						return err
					}
					if !created {
						return fmt.Errorf("existing concept title %q has a different origin", c.Title)
					}
					material := Resource{Kind: "article", Title: a.Title, URL: a.URL, Body: c.Evidence}
					if err = u.attachMaterial(ctx, tx, id, material, now); err != nil {
						return err
					}
					var materialID int64
					if err = tx.QueryRowContext(ctx, "SELECT id FROM learning_resources WHERE user_id=? AND idea_id=? AND url=?", u.uid, id, a.URL).Scan(&materialID); err != nil {
						return err
					}
					_, err = u.addItem(ctx, tx, NewItem{IdeaID: id, Prompt: c.Prompt, Answer: c.Answer, Source: a.URL, sourceMaterialID: materialID}, now)
				}
				if err != nil {
					return err
				}
				if removed != 0 {
					return fmt.Errorf("imported concept %q has been removed", c.Title)
				}
				ids[c.Key] = id
			}
			for _, c := range a.Concepts {
				for _, foundation := range c.BuildsOn {
					from, ok := ids[foundation]
					if !ok {
						return fmt.Errorf("unknown prerequisite %q", foundation)
					}
					if err := u.setConceptEdge(ctx, tx, from, ids[c.Key], Prerequisite, 1); err != nil {
						return err
					}
				}
			}
		}
		if preview {
			return rollback
		}
		return nil
	})
	if errors.Is(err, rollback) {
		return nil
	}
	return err
}
