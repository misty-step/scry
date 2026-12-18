package web

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"scry/internal/app"
	"scry/internal/store"
)

func topicFilter(q url.Values) store.TopicFilter {
	f := store.TopicFilter{Search: strings.TrimSpace(q.Get("find")), Sort: "priority"}
	f.Page, _ = strconv.Atoi(q.Get("page"))
	switch q.Get("group") {
	case "focus", "paused":
		f.State = q.Get("group")
	}
	switch q.Get("sort") {
	case "name", "recent":
		f.Sort = q.Get("sort")
	}
	return f
}

func topicQuery(f store.TopicFilter) string {
	q := url.Values{"view": {"by-topic"}}
	if f.Search != "" {
		q.Set("find", f.Search)
	}
	if f.State != "" {
		q.Set("group", f.State)
	}
	if f.Sort != "priority" {
		q.Set("sort", f.Sort)
	}
	if f.Page > 1 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	return q.Encode()
}

func (s *Server) topicIndex(w http.ResponseWriter, r *http.Request, c *rc) error {
	f := topicFilter(r.URL.Query())
	f.Before = app.EndOfDay(c.user, s.App.Now())
	index, err := c.us.TopicIndex(r.Context(), f)
	if err != nil {
		return err
	}
	f.Page = index.Page
	link := func(f store.TopicFilter) string { return "/library?" + topicQuery(f) }
	group := func(state string) string {
		next := f
		next.State, next.Page = state, 1
		return link(next)
	}
	sortBy := func(order string) string {
		next := f
		next.Sort, next.Page = order, 1
		return link(next)
	}
	clear := f
	clear.Search, clear.Page = "", 1
	data := map[string]any{
		"Title": "Topics", "Nav": "library", "Index": index, "Filter": f, "Params": topicQuery(f),
		"All": group(""), "Focus": group("focus"), "Paused": group("paused"),
		"Priority": sortBy("priority"), "Recent": sortBy("recent"), "Name": sortBy("name"),
		"Clear": link(clear), "Notice": topicNotices[r.URL.Query().Get("changed")],
	}
	if f.Page > 1 {
		prev := f
		prev.Page--
		data["Previous"] = link(prev)
	}
	if f.Page < index.Pages {
		next := f
		next.Page++
		data["Next"] = link(next)
	}
	return s.render(w, r, c, http.StatusOK, "topics.html", data)
}

var topicNotices = map[string]string{
	"focus":   "In focus for upcoming sessions.",
	"unfocus": "Back to normal priority.",
	"pause":   "Topic paused in mixed sessions.",
	"resume":  "Topic resumed.",
}

func (s *Server) topicPreference(w http.ResponseWriter, r *http.Request, c *rc) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	action := r.PostFormValue("preference")
	if topicNotices[action] == "" {
		http.Error(w, "Choose a topic action.", http.StatusBadRequest)
		return nil
	}
	if err := c.us.SetTopicPreference(r.Context(), id, action, s.App.Now()); err != nil {
		return err
	}
	f := topicFilter(r.URL.Query())
	return back(w, r, "/library?"+topicQuery(f)+"&changed="+action+"#topic-"+strconv.FormatInt(id, 10))
}
