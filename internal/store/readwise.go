package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// ReadwiseConcept is one grounded recall target. Key is stable within its archive.
type ReadwiseConcept struct {
	Key, Title, Definition, Prompt, Answer, Evidence string
	BuildsOn                                         []string `yaml:"builds_on" json:"builds_on"`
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
		ids := map[string]int64{}
		for _, article := range articles {
			for _, c := range article.Concepts {
				key := article.ID + "/" + c.Key
				if _, ok := ids[key]; ok {
					return fmt.Errorf("duplicate concept key %q", key)
				}
				id, err := u.importReadwiseConcept(ctx, tx, article, c, now)
				if err != nil {
					return err
				}
				ids[key] = id
			}
		}
		for _, article := range articles {
			for _, c := range article.Concepts {
				to := ids[article.ID+"/"+c.Key]
				for _, ref := range c.BuildsOn {
					key := ref
					if !strings.Contains(ref, "/") {
						key = article.ID + "/" + ref
					}
					from, ok := ids[key]
					if !ok {
						err := tx.QueryRowContext(ctx, "SELECT id FROM ideas WHERE user_id=? AND origin=? AND deleted_at=0", u.uid, "readwise:"+key).Scan(&from)
						if errors.Is(err, sql.ErrNoRows) {
							return fmt.Errorf("unknown prerequisite %q", key)
						}
						if err != nil {
							return err
						}
					}
					if err := u.setConceptEdge(ctx, tx, from, to, Prerequisite, 1); err != nil {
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

func (u *UserStore) importReadwiseConcept(ctx context.Context, tx *sql.Tx, a ReadwiseArticle, c ReadwiseConcept, now time.Time) (int64, error) {
	origin := "readwise:" + a.ID + "/" + c.Key
	var id, removed int64
	err := tx.QueryRowContext(ctx, "SELECT id,deleted_at FROM ideas WHERE user_id=? AND origin=?", u.uid, origin).Scan(&id, &removed)
	if err == nil {
		if removed != 0 {
			return 0, fmt.Errorf("imported concept %q has been removed", c.Title)
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	id, created, err := u.ensureIdea(ctx, tx, 0, c.Title, c.Definition, origin, now)
	if err != nil {
		return 0, err
	}
	if !created {
		return 0, fmt.Errorf("existing concept title %q has a different origin", c.Title)
	}
	material := Resource{Kind: "article", Title: a.Title, URL: a.URL, Body: c.Evidence}
	if err := u.attachMaterial(ctx, tx, id, material, now); err != nil {
		return 0, err
	}
	var materialID int64
	if err := tx.QueryRowContext(ctx, "SELECT id FROM learning_resources WHERE user_id=? AND idea_id=? AND url=?", u.uid, id, a.URL).Scan(&materialID); err != nil {
		return 0, err
	}
	_, err = u.addItem(ctx, tx, NewItem{IdeaID: id, Prompt: c.Prompt, Answer: c.Answer, Source: a.URL, sourceMaterialID: materialID}, now)
	return id, err
}
