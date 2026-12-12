package web

import (
	"net/http"
	"net/url"
	"strconv"

	"scry/internal/app"
	"scry/internal/store"
)

func (s *Server) libraryOutline(r *http.Request, c *rc, id int64, data map[string]any) (store.OutlinePage, error) {
	ctx, q := r.Context(), r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	if id == 0 && q.Get("view") == "topics" && q.Get("topic") != "" {
		var err error
		if id, err = positivePathID(q.Get("topic")); err != nil {
			return store.OutlinePage{}, err
		}
	}
	p, err := c.us.OutlinePage(ctx, id, page)
	if err != nil {
		return p, err
	}
	if p.Page == 0 {
		p.Ideas, err = c.us.Outline(ctx)
		if err != nil {
			return p, err
		}
		if st, err := s.App.Standing(ctx, c.user, p.Ideas); err == nil {
			data["Standing"] = st
		} else {
			s.Log.ErrorContext(ctx, "topics: reading mastery", "err", err)
		}
		return p, nil
	}
	data["Standing"] = app.OutlineStanding(p)
	data["PagedOutline"], data["OutlinePage"], data["OutlinePages"] = true, p.Page, p.Pages
	link := func(page int) string {
		args := url.Values{"view": {"topics"}, "page": {strconv.Itoa(page)}}
		if p.TopicID != 0 {
			args.Set("topic", strconv.FormatInt(p.TopicID, 10))
		}
		return "/library?" + args.Encode()
	}
	if p.Page > 1 {
		data["OutlinePrevious"] = link(p.Page - 1)
	}
	if p.Page < p.Pages {
		data["OutlineNext"] = link(p.Page + 1)
	}
	return p, nil
}

func libraryItems(r *http.Request, c *rc, idea store.Idea, total int, data map[string]any) ([]store.Item, error) {
	const size = 48
	page, _ := strconv.Atoi(r.URL.Query().Get("cards"))
	pages := max(1, (total+size-1)/size)
	page = min(pages, max(1, page))
	data["ItemPage"], data["ItemPages"], data["ItemTotal"] = page, pages, total
	link := func(page int) string {
		return "/library/ideas/" + strconv.FormatInt(idea.ID, 10) + "?cards=" + strconv.Itoa(page)
	}
	if page > 1 {
		data["ItemPrevious"] = link(page - 1)
	}
	if page < pages {
		data["ItemNext"] = link(page + 1)
	}
	return c.us.PageItems(r.Context(), idea, (page-1)*size, size)
}
