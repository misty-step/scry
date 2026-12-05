package web

import (
	"context"
	"net/url"
	"strings"

	"scry/internal/store"
)

// Study materials teach the concept. Quiz relationships remain available
// to the concept map, spoiler filtering and authenticated API.
type connectedView struct {
	Count     string
	Resources []resourceRow
	// Ideas are the concepts this card's idea connects to (its links and,
	// at the top level, the ideas inside it), shown after grading in the
	// review's Study materials drawer as links to their concept pages,
	// never to their cards (Review S1).
	Ideas []ideaLink
}

type ideaLink struct {
	ID             int64
	Title, Summary string
}

// maxReviewIdeas is how many connected ideas the review lists.
const maxReviewIdeas = 6

type resourceRow struct {
	ID                           int64
	Kind, Title, URL, Host, Body string
}

func newConnected(rs []store.Resource) *connectedView {
	if len(rs) == 0 {
		return nil
	}
	out := &connectedView{Count: plural(len(rs), "material", "materials")}
	for _, r := range rs {
		row := resourceRow{ID: r.ID, Kind: strings.ToUpper(r.Kind), Title: r.Title, Body: r.Body}
		if u, err := url.Parse(r.URL); err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" {
			row.URL, row.Host = r.URL, u.Hostname()
		}
		out.Resources = append(out.Resources, row)
	}
	return out
}

func (s *Server) cardConnected(ctx context.Context, c *rc, it store.Item) *connectedView {
	res, err := c.us.CardResources(ctx, it.ID)
	if err != nil {
		s.Log.ErrorContext(ctx, "card resources failed", "err", err, "item", it.ID)
		return nil
	}
	return newConnected(res)
}

// reviewConnected is the review's drawer: the card's study materials and,
// after them, the ideas its idea connects to. Nil when there is neither.
func (s *Server) reviewConnected(ctx context.Context, c *rc, it store.Item) *connectedView {
	v := s.cardConnected(ctx, c, it)
	ideas, err := c.us.Related(ctx, it.IdeaID)
	if err != nil {
		s.Log.ErrorContext(ctx, "related ideas failed", "err", err, "item", it.ID)
	}
	if len(ideas) == 0 {
		return v
	}
	if v == nil {
		v = &connectedView{}
	}
	for _, i := range ideas {
		if len(v.Ideas) == maxReviewIdeas {
			break
		}
		v.Ideas = append(v.Ideas, ideaLink{ID: i.ID, Title: i.Title, Summary: i.Summary})
	}
	return v
}
