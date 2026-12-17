package cli

import (
	"bytes"
	"encoding/json"
	"flag"
	"net/url"
	"strconv"
	"strings"
)

func (r *run) plan(args []string) error {
	if len(args) == 1 && (args[0] == "goals" || args[0] == "runs") {
		return r.planWrite("/api/v1/plan/" + args[0])
	}
	fs := flag.NewFlagSet("plan", flag.ContinueOnError)
	card := fs.String("card", "", "include this card's revision")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("use plan [--card ID], plan goals or plan runs")
	}
	path := "/api/v1/plan"
	if fs.NFlag() > 0 {
		n, err := id("card id", *card)
		if err != nil {
			return err
		}
		path += "?card_id=" + n
	}
	return r.answer("GET", path, nil, r.showPlan)
}

func (r *run) history(args []string) error {
	fs := flag.NewFlagSet("history", flag.ContinueOnError)
	q := url.Values{}
	fs.Func("after", "cursor", func(s string) error {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n < 0 {
			return usageErr("after must be a nonnegative cursor")
		}
		q.Set("after", strconv.FormatInt(n, 10))
		return nil
	})
	fs.Func("item", "card id", func(s string) error {
		n, err := id("card id", s)
		q.Set("item_id", n)
		return err
	})
	fs.Func("limit", "page size", func(s string) error {
		n, err := id("limit", s)
		q.Set("limit", n)
		return err
	})
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("use history [--after N] [--item ID] [--limit N]")
	}
	path := "/api/v1/history"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	return r.answer("GET", path, nil, r.showPlan)
}

func (r *run) proposals(args []string) error {
	if len(args) == 0 {
		return r.planWrite("/api/v1/proposals")
	}
	if len(args) != 2 || (args[1] != "decisions" && args[1] != "check") {
		return usageErr("use proposals, proposals ID decisions or proposals ID check")
	}
	if len(args[0]) != 32 || strings.Trim(args[0], "0123456789abcdef") != "" {
		return usageErr("expected a 32-character lowercase hex proposal ID")
	}
	return r.planWrite("/api/v1/proposals/" + args[0] + "/" + args[1])
}

func (r *run) planWrite(path string) error {
	body, err := r.readFile("-")
	if err != nil {
		return err
	}
	// Never submit a valid prefix of an oversized document.
	if len(body) >= 4<<20 || !json.Valid(body) || bytes.TrimSpace(body)[0] != '{' {
		return usageErr("expected one JSON object smaller than 4 MiB on stdin")
	}
	return r.answer("POST", path, body, r.showPlan)
}

// Keep evidence, revision IDs and pagination cursors visible even in plain mode.
func (r *run) showPlan(m map[string]any) {
	b, _ := json.MarshalIndent(m, "", "  ")
	r.printf("%s\n", b)
}

func (r *run) splits(args []string) error {
	const path = "/api/v1/splits"
	if len(args) == 1 && args[0] == "propose" {
		return r.planWrite(path)
	}
	if len(args) == 2 && args[1] == "decisions" {
		n, err := id("split id", args[0])
		if err != nil {
			return err
		}
		return r.planWrite(path + "/" + n + "/decisions")
	}
	fs := flag.NewFlagSet("splits", flag.ContinueOnError)
	q := url.Values{}
	for arg, field := range map[string]string{"card": "card_id", "before": "before"} {
		fs.Func(arg, field, func(s string) error {
			n, err := id(strings.ReplaceAll(field, "_", " "), s)
			q.Set(field, n)
			return err
		})
	}
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("use splits [--card ID] [--before N], splits propose or splits ID decisions")
	}
	endpoint := path
	if len(q) > 0 {
		endpoint += "?" + q.Encode()
	}
	return r.answer("GET", endpoint, nil, r.showPlan)
}
