// Command scry-topology imports learner-scoped Readwise archives or consolidates outline sections.
package main

import (
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
	"scry/internal/store"
)

//go:embed catalog.yaml
var catalog []byte

func parseArticle(raw []byte) (store.ReadwiseArticle, error) {
	var article store.ReadwiseArticle
	s := strings.ReplaceAll(string(raw), "\r\n", "\n")
	front, ok := strings.CutPrefix(s, "---\n")
	meta, body, end := strings.Cut(front, "\n---\n")
	if !ok || !end {
		return article, errors.New("missing Readwise YAML front matter")
	}
	var f struct {
		ID, Title, URL string
		Scry           []store.ReadwiseConcept
	}
	if err := yaml.Unmarshal([]byte(meta), &f); err != nil {
		return article, err
	}
	link, err := url.Parse(f.URL)
	if err != nil || link.Host == "" || (link.Scheme != "https" && link.Scheme != "http") || f.ID == "" || f.Title == "" {
		return article, errors.New("archive requires id, title and article URL")
	}
	concepts := f.Scry
	if len(concepts) == 0 {
		var curated map[string][]store.ReadwiseConcept
		if err := yaml.Unmarshal(catalog, &curated); err != nil {
			return article, err
		}
		concepts = curated[f.ID]
	}
	if len(concepts) == 0 {
		return article, errors.New("add a scry concept list to this archive's front matter")
	}
	for _, c := range concepts {
		if c.Key == "" || c.Title == "" || c.Prompt == "" || c.Definition == "" || c.Answer == "" || c.Evidence == "" || !strings.Contains(body, c.Evidence) {
			return article, fmt.Errorf("incomplete concept or missing source passage for %q", c.Key)
		}
	}
	return store.ReadwiseArticle{ID: f.ID, Title: f.Title, URL: f.URL, Concepts: concepts}, nil
}

func run() error {
	db := flag.String("db", "", "existing Scry database")
	email := flag.String("learner", "", "learner email")
	dry := flag.Bool("dry-run", false, "validate import and roll it back")
	flag.Parse()
	args := flag.Args()
	if *db == "" || *email == "" || len(args) < 2 {
		return errors.New("use --db FILE --learner EMAIL [--dry-run] import ARCHIVE... or merge DESTINATION SOURCE...")
	}
	if _, err := os.Stat(*db); err != nil {
		return err
	}
	s, err := store.Open(*db)
	if err != nil {
		return err
	}
	defer s.Close()
	ctx := context.Background()
	user, err := s.UserByEmail(ctx, *email)
	if err != nil {
		return err
	}
	u := s.For(user.ID)
	switch args[0] {
	case "import":
		var articles []store.ReadwiseArticle
		for _, path := range args[1:] {
			raw, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			article, err := parseArticle(raw)
			if err != nil {
				return fmt.Errorf("%s: %w", path, err)
			}
			articles = append(articles, article)
		}
		if err := u.ImportReadwise(ctx, articles, time.Now(), *dry); err != nil {
			return err
		}
		for _, a := range articles {
			for _, c := range a.Concepts {
				fmt.Printf("%s · %s (builds on %v)\n", a.Title, c.Title, c.BuildsOn)
			}
		}
		return nil
	case "merge":
		if *dry || len(args) < 3 {
			return errors.New("merge requires destination and source IDs")
		}
		var ids []int64
		for _, arg := range args[1:] {
			id, err := strconv.ParseInt(arg, 10, 64)
			if err != nil || id < 1 {
				return fmt.Errorf("invalid concept ID %q", arg)
			}
			ids = append(ids, id)
		}
		return u.MergeConcepts(ctx, ids[0], ids[1:], time.Now())
	default:
		return fmt.Errorf("unknown command %q", args[0])
	}
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
