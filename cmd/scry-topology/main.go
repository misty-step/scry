// Command scry-topology imports learner-scoped Readwise archives or consolidates outline sections.
package main

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
	"scry/internal/ai"
	"scry/internal/store"
)

//go:embed catalog.yaml
var catalog []byte

type topologyDrafter interface {
	DraftTopology(context.Context, string) (string, error)
}

func parseArticle(raw []byte, plans map[string][]store.ReadwiseConcept, model topologyDrafter) (store.ReadwiseArticle, error) {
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
	if err != nil || link.Host == "" || (link.Scheme != "https" && link.Scheme != "http") || (f.ID == "" || strings.Contains(f.ID, "/")) || f.Title == "" {
		return article, errors.New("archive requires id, title and article URL")
	}
	concepts := plans[f.ID]
	if len(concepts) == 0 {
		concepts = f.Scry
	}
	if len(concepts) == 0 {
		var curated map[string][]store.ReadwiseConcept
		if err := yaml.Unmarshal(catalog, &curated); err != nil {
			return article, err
		}
		concepts = curated[f.ID]
	}
	if len(concepts) == 0 && model != nil {
		raw, err := model.DraftTopology(context.Background(), body)
		if err != nil {
			return article, err
		}
		if err := json.Unmarshal([]byte(raw), &concepts); err != nil {
			return article, err
		}
	}
	if len(concepts) == 0 {
		return article, errors.New("supply a reviewed --catalog, add scry front matter, or use draft to generate a catalog")
	}
	for _, c := range concepts {
		if c.Key == "" || strings.Contains(c.Key, "/") || c.Title == "" || c.Prompt == "" || c.Definition == "" || c.Answer == "" || c.Evidence == "" || !strings.Contains(body, c.Evidence) {
			return article, fmt.Errorf("incomplete concept or missing source passage for %q", c.Key)
		}
	}
	return store.ReadwiseArticle{ID: f.ID, Title: f.Title, URL: f.URL, Concepts: concepts}, nil
}

func run() error {
	db := flag.String("db", "", "existing Scry database")
	email := flag.String("learner", "", "learner email")
	dry := flag.Bool("dry-run", false, "validate import and roll it back")
	catalogPath := flag.String("catalog", "", "additional source-keyed YAML concept plans")
	flag.Parse()
	args := flag.Args()
	var plans map[string][]store.ReadwiseConcept
	if *catalogPath != "" {
		raw, err := os.ReadFile(*catalogPath)
		if err != nil {
			return err
		}
		if err = yaml.Unmarshal(raw, &plans); err != nil {
			return err
		}
	}
	if len(args) == 2 && args[0] == "draft" {
		raw, err := os.ReadFile(args[1])
		if err != nil {
			return err
		}
		var model topologyDrafter
		if os.Getenv("SCRY_MODE") == "live" {
			model, err = ai.NewClaudeWithRouter(os.Getenv("ANTHROPIC_API_KEY"), os.Getenv("OPENROUTER_API_KEY"), os.Getenv("SCRY_DRAFT_MODEL"), "")
			if err != nil {
				return err
			}
		}
		article, err := parseArticle(raw, plans, model)
		if err != nil {
			return err
		}
		return yaml.NewEncoder(os.Stdout).Encode(map[string][]store.ReadwiseConcept{article.ID: article.Concepts})
	}
	if *db == "" || *email == "" || len(args) < 2 {
		return errors.New("use --db FILE --learner EMAIL [--dry-run] import ARCHIVE... or merge DESTINATION SOURCE...")
	}
	if _, err := os.Stat(*db); err != nil {
		return err
	}
	path := *db
	if *dry {
		// Run startup migrations as well as import writes on a private SQLite snapshot.
		dir, err := os.MkdirTemp("", "scry-topology-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(dir)
		path = filepath.Join(dir, "preview.db")
		absolute, err := filepath.Abs(*db)
		if err != nil {
			return err
		}
		srcURL := url.URL{Scheme: "file", Path: absolute, RawQuery: "mode=ro"}
		source, err := sql.Open("sqlite", srcURL.String())
		if err != nil {
			return err
		}
		defer source.Close()
		if _, err = source.Exec("VACUUM INTO ?", path); err != nil {
			return err
		}
	}
	s, err := store.Open(path)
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
			article, err := parseArticle(raw, plans, nil)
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
