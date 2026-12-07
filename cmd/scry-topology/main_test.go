package main

import (
	"context"
	"reflect"
	"scry/internal/store"
	"strings"
	"testing"
)

func TestReadwiseMarkdownRequiresCitedEvidence(t *testing.T) {
	for _, test := range []struct{ id, body string }{
		{"01m91sb05wk2gbh8w8paq5nrah", "Receives incoming events from triggers and matches them to active subscriptions.\nToo much noise and users mute the agent"},
		{"01m96zrd3tds61qc1ghagxvprd", "Every AI system a firm deploys should deliver a real-world outcome that can be concretely verified.\nSpend intelligence where outcomes vary and stakes are high"},
	} {
		header := "---\nid: " + test.id + "\ntitle: Source\nurl: https://example.org/source\n---\n"
		article, err := parseArticle([]byte(strings.ReplaceAll(header+test.body, "\n", "\r\n")), nil, nil)
		if err != nil || len(article.Concepts) != 2 || len(article.Concepts[1].BuildsOn) != 1 {
			t.Fatal(article, err)
		}
		if _, err := parseArticle([]byte(header+"unrelated content"), nil, nil); err == nil {
			t.Fatal("accepted missing evidence")
		}
	}
}

type archiveDraft string

func (plan archiveDraft) DraftTopology(context.Context, string) (string, error) {
	return string(plan), nil
}

func TestDraftUncataloguedMarkdownAndImportSavedPlan(t *testing.T) {
	raw := []byte("---\nid: custom\ntitle: Intake\nurl: https://example.org/intake\n---\nEvents wake idle workers.")
	plan := archiveDraft(`[{"key":"wake","title":"Event intake","definition":"Events activate workers.","prompt":"What can activate an idle worker?","answer":"An event.","evidence":"Events wake idle workers.","builds_on":[]}]`)
	article, err := parseArticle(raw, nil, plan)
	if err != nil {
		t.Fatal(err)
	}
	replay, err := parseArticle(raw, map[string][]store.ReadwiseConcept{"custom": article.Concepts}, nil)
	if err != nil || !reflect.DeepEqual(article, replay) {
		t.Fatal(replay, err)
	}
}
