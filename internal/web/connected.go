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
}

type resourceRow struct {
	Kind, Title, URL, Host, Body string
}

func newConnected(rs []store.Resource) *connectedView {
	if len(rs) == 0 {
		return nil
	}
	out := &connectedView{Count: plural(len(rs), "material", "materials")}
	for _, r := range rs {
		row := resourceRow{Kind: strings.ToUpper(r.Kind), Title: r.Title, Body: r.Body}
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

func (s *Server) ideaConnected(ctx context.Context, c *rc, ideaID int64) *connectedView {
	res, err := c.us.IdeaResources(ctx, ideaID)
	if err != nil {
		s.Log.ErrorContext(ctx, "idea resources failed", "err", err, "idea", ideaID)
		return nil
	}
	return newConnected(res)
}
