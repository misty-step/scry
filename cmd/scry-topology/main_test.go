package main

import (
	"strings"
	"testing"
)

func TestReadwiseMarkdownRequiresCitedEvidence(t *testing.T) {
	for _, test := range []struct{ id, body string }{
		{"01m91sb05wk2gbh8w8paq5nrah", "Receives incoming events from triggers and matches them to active subscriptions.\nToo much noise and users mute the agent"},
		{"01m96zrd3tds61qc1ghagxvprd", "Every AI system a firm deploys should deliver a real-world outcome that can be concretely verified.\nSpend intelligence where outcomes vary and stakes are high"},
	} {
		header := "---\nid: " + test.id + "\ntitle: Source\nurl: https://example.org/source\n---\n"
		article, err := parseArticle([]byte(strings.ReplaceAll(header+test.body, "\n", "\r\n")))
		if err != nil || len(article.Concepts) != 2 || len(article.Concepts[1].BuildsOn) != 1 {
			t.Fatal(article, err)
		}
		if _, err := parseArticle([]byte(header + "unrelated content")); err == nil {
			t.Fatal("accepted missing evidence")
		}
	}
}
