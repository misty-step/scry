package cli_test

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"scry/internal/cli"
)

func TestStory_PLAN2_PlanCLI(t *testing.T) {
	const id = "0123456789abcdef0123456789abcdef"
	const payload = `{"revision":9007199254740997}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Header.Get("Authorization") != "Bearer standin" {
			t.Error("missing authorization")
		}
		b, err := io.ReadAll(req.Body)
		if err != nil || (req.Method == "POST" && (string(b) != payload || req.Header.Get("Content-Type") != "application/json")) || (req.Method == "GET" && len(b) != 0) {
			t.Errorf("unexpected request %q, %v", b, err)
		}
		fmt.Fprintf(w, "{\"call\":%q}", req.Method+" "+req.URL.RequestURI())
	}))
	defer srv.Close()
	env := map[string]string{"SCRY_URL": srv.URL, "SCRY_API_TOKEN": "standin"}
	for args, expected := range map[string]string{
		"splits":                                "GET /api/v1/splits",
		"splits --card scry#7 --before 5":       "GET /api/v1/splits?before=5&card_id=7",
		"splits propose":                        "POST /api/v1/splits",
		"splits 3 decisions":                    "POST /api/v1/splits/3/decisions",
		"plan":                                  "GET /api/v1/plan",
		"plan --card scry#3":                    "GET /api/v1/plan?card_id=3",
		"history":                               "GET /api/v1/history",
		"history --after 0 --limit 7 --item 12": "GET /api/v1/history?after=0&item_id=12&limit=7",
		"plan goals":                            "POST /api/v1/plan/goals",
		"plan runs":                             "POST /api/v1/plan/runs",
		"proposals":                             "POST /api/v1/proposals",
		"proposals " + id + " decisions":        "POST /api/v1/proposals/" + id + "/decisions",
		"proposals " + id + " check":            "POST /api/v1/proposals/" + id + "/check",
	} {
		m := object(t, runCLI(env, payload, strings.Fields("--json "+args)...))
		if m["call"] != expected {
			t.Errorf("%s got %v, want %s", args, m, expected)
		}
	}
	for _, args := range []string{"splits --card 0", "splits --before -1", "splits ../x decisions", "splits apply", "plan --card 0", "plan goals --card 5", "history --after -1", "history --item 0", "history --limit -1", "proposals ../foo check", "proposals " + strings.ToUpper(id) + " decisions", "proposals " + id + " other"} {
		if got := runCLI(env, payload, strings.Fields(args)...); got.code != cli.ExitUsage {
			t.Errorf("%s got %+v", args, got)
		}
	}
	for _, input := range []string{"", "null", "[]", "{} {}", "broken"} {
		if got := runCLI(env, input, "plan", "runs"); got.code != cli.ExitUsage {
			t.Errorf("accepted %q", input)
		}
	}
}
