// Package cli is scry-cli: Scry from a terminal, for agents and people who
// would rather not open a browser ([AX-2]).
//
// It is a thin client of the headless API (/api/v1, internal/web/api.go):
// every command is one request with the learner's API token, so it can do
// exactly what that API allows and nothing else. It holds no state and
// keeps no files.
//
// Conventions an agent can rely on:
//
//   - Configuration comes from the environment: SCRY_URL and
//     SCRY_API_TOKEN. The token is never taken from a flag (so it cannot
//     land in shell history or a process list) and is never printed,
//     logged or echoed in an error.
//   - --json prints the API's JSON on stdout, one object, nothing else.
//     Without it, stdout is a few plain lines for a person.
//   - stdout carries results only. A failure prints nothing on stdout,
//     says why on stderr (as one JSON object under --json) and exits with
//     a code that names the kind of failure (see the Exit* constants).
package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"
)

// Exit codes. They are part of the interface: a script branches on them.
const (
	ExitOK          = 0 // done
	ExitFailure     = 1 // something unexpected
	ExitUsage       = 2 // a bad command line, or SCRY_URL / SCRY_API_TOKEN missing
	ExitAuth        = 3 // the token is missing, wrong or revoked (401, 403)
	ExitNotFound    = 4 // not in this learner's library (404)
	ExitRefused     = 5 // the request broke a rule or does not fit the session (400, 409, 422)
	ExitPlan        = 6 // no active plan, or no allowance left (402)
	ExitUnavailable = 7 // the server is down, unhealthy or could not judge (network, 5xx)
)

// Version is the client's version, set at build time.
var Version = "dev"

// Env is everything a run touches, so tests can drive it.
type Env struct {
	Args   []string // without the program name
	Getenv func(string) string
	Stdin  io.Reader
	Stdout io.Writer
	Stderr io.Writer
	HTTP   *http.Client // nil: a client with a 90 s timeout
}

const usage = `scry-cli: Scry from a terminal, for agents and scripts.

Usage:
  scry-cli [--json] <command> [arguments]

Environment:
  SCRY_URL        the Scry server, e.g. https://scry.example.com
  SCRY_API_TOKEN  an API token from Settings → API Tokens (never printed)

Look:
  health                      is the server up? (needs no token)
  stats                       whose library, what is due, reviews, the plan
  ideas [--q WORDS]           the outline of ideas
  ideas get ID                one idea: its cards, links and resources
  items list [--idea ID] [--due] [--limit N] [--offset N]
  items search WORDS...       every word, in question, answer or idea
  items get ID                one card: schedule, history, related cards
  removed                     recently removed, restorable for 30 days
  shelf                       the starter sets
  export [--format json|md|csv]

Change:
  items add --question Q --answer A --idea IDEA [--summary S] [--exact]
            [--source S] [--tag T]... [--related-idea TITLE]...
  items add --file cards.json (or - for stdin; the POST /api/v1/items body)
  items edit ID [--question Q] [--answer A] [--idea IDEA] [--exact=true|false]
  items delete ID | items restore ID | items snooze ID
  ideas delete ID | ideas restore ID
  shelf add SLUG

Study:
  due [--idea ID]             press Study: the card waiting and the queue
  review ID --answer TEXT     answer the waiting card; prints the verdict,
                              the reason, the correct answer and the next card
                              (--answer-file FILE, or - for stdin)
  again ID --answer TEXT      "Again" on an exact text just answered: one more
                              try, as practice (the schedule does not move)
  explain REVIEW_ID           Ask Why? about a judged answer
  explain --item ID           ... about a card's latest review

Agents:
  mcp                         every command above as MCP tools, over stdio

Flags:
  --json       print the API's JSON on stdout (errors: JSON on stderr)
  --url URL    the server, instead of SCRY_URL
  -h, --help   this text; "scry-cli <command> --help" for one command

Exit codes:
  0 ok   1 unexpected   2 usage or missing configuration   3 token refused
  4 not found   5 refused (broke a rule, or not the waiting card)
  6 no active plan or allowance   7 server unavailable or could not judge
`

// commandHelp is the one-screen help for each command. Each (sub)command
// has a sentence of its own: the MCP tool for it ([AX-3], mcp.go) uses
// that sentence as its description.
var commandHelp = map[string]string{
	"health": "scry-cli health\n  Ask whether the server is up (GET /healthz); it needs and sends no token.\n  Exit 0 when the server answers healthy, 7 otherwise.\n",
	"stats":  "scry-cli stats\n  Show the learner, the library in counts, what is due, reviews and the plan (GET /api/v1/stats).\n",
	"ideas": "scry-cli ideas [--q WORDS]\n  List the outline of ideas, or only those whose title or summary holds WORDS.\n" +
		"scry-cli ideas get ID\n  Show one idea with its cards, related ideas and resources.\n" +
		"scry-cli ideas delete ID\n  Remove an idea and its cards, restorable for 30 days.\n" +
		"scry-cli ideas restore ID\n  Bring back an idea removed in the last 30 days, with its cards.\n",
	"items": "scry-cli items list [--idea ID] [--due] [--limit N] [--offset N]\n  List cards: one idea's (--idea), only those due today (--due), a page at a time (--limit, 50 by default and at most 200; --offset).\n" +
		"scry-cli items search WORDS...\n  Find the cards holding every word, in the question, answer or idea.\n" +
		"scry-cli items get ID\n  Show one card: its schedule, history and related cards.\n" +
		"scry-cli items add --question Q --answer A --idea IDEA [--summary S] [--exact] [--source S] [--tag T]... [--related-idea TITLE]...\n" +
		"scry-cli items add --file cards.json|-\n  Add cards straight to the library: one by flags, or a JSON list of cards (or the POST /api/v1/items body) from a file or stdin.\n" +
		"scry-cli items edit ID [--question Q] [--answer A] [--idea IDEA] [--exact=true|false]\n  Change a card's question, correct answer, idea or exact flag; what is left out keeps its value.\n" +
		"scry-cli items delete ID\n  Remove a card, restorable for 30 days.\n" +
		"scry-cli items restore ID\n  Bring back a card removed in the last 30 days.\n" +
		"scry-cli items snooze ID\n  Put a card away until tomorrow in the learner's time zone.\n",
	"removed": "scry-cli removed\n  List the cards and ideas removed in the last 30 days, which can still be restored (GET /api/v1/removed).\n",
	"shelf":   "scry-cli shelf\n  List the starter sets and whether each is in the library.\nscry-cli shelf add SLUG\n  Add one starter set to the library.\n",
	"due":     "scry-cli due [--idea ID]\n  Press Study: goes on with the open session or plans one (--idea: only that idea).\n  Prints the card waiting for an answer and the queue behind it. Never an answer.\n",
	"review":  "scry-cli review ID --answer TEXT\nscry-cli review ID --answer-file FILE|-\n  Answer the waiting card (ID from \"due\") and get the verdict (correct, almost,\n  incorrect), the one-line reason, the correct answer, the new schedule and the next\n  card. Exit 5 if ID is not the waiting card; 7 if the answer could not be judged\n  (nothing is recorded: send it again). Repeating an answer the session already\n  has (a retry after a lost response) prints the judgment made then, exit 0, with\n  \"already_reviewed\": true under --json; nothing is judged or charged twice.\n",
	"again":   "scry-cli again ID --answer TEXT\nscry-cli again ID --answer-file FILE|-\n  \"Again\" on an exact text (a card judged word for word), as the Study screen\n  offers it: right after \"review ID\", while that judgment is still up, put the card\n  back up and try it once more. The attempt is practice: it is judged word for word\n  and kept in the card's history, and the schedule does not move. It can be repeated.\n  Exit 5 if Again is not on offer for ID (not an exact text, not just answered, or\n  Study has moved on).\n",
	"explain": "scry-cli explain REVIEW_ID\nscry-cli explain --item ID\n  Ask Why? about a model-judged answer, by its review id or a card's latest review.\n  Never changes the grade or the schedule.\n",
	"export":  "scry-cli export [--format json|md|csv]\n  Download everything in the library, as Settings → Your data does.\n  Under --json (and as an MCP tool) only --format json.\n",
	"mcp": "scry-cli mcp\n  Serve every command above to an agent as its own Model Context Protocol (MCP) tools, over stdio.\n" +
		"  JSON-RPC 2.0, one message per line (MCP 2025-11-25): initialize, ping, tools/list, tools/call.\n" +
		"  One tool per command (items_add, review, ...), each with a strict JSON Schema; a result is\n" +
		"  that command's --json output, the token redacted. Stdout carries protocol messages only.\n" +
		"  It runs until stdin closes, then exits 0. It reads SCRY_URL and SCRY_API_TOKEN (exit 2 if missing).\n" +
		"  The one line an agent's configuration needs (e.g. mcpServers in .mcp.json):\n" +
		"    \"scry\": {\"command\": \"scry-cli\", \"args\": [\"mcp\"], \"env\": {\"SCRY_URL\": \"https://scry.example.com\", \"SCRY_API_TOKEN\": \"<your token>\"}}\n",
}

// takesValue names the command flags that take a value as the next
// argument; that value is never read as a global flag.
var takesValue = map[string]bool{
	"answer": true, "answer-file": true, "question": true, "idea": true, "summary": true, "source": true, "tag": true,
	"related-idea": true, "file": true, "q": true, "limit": true, "offset": true, "format": true, "item": true,
}

// fail is an error with the exit code it should end the run with.
type fail struct {
	code   int
	msg    string
	status int             // the HTTP status, when the server answered
	body   json.RawMessage // the server's JSON error body, when it sent one
}

func (f *fail) Error() string { return f.msg }

func usageErr(format string, args ...any) error {
	return &fail{code: ExitUsage, msg: fmt.Sprintf(format, args...)}
}

// run is one invocation.
type run struct {
	env   Env
	json  bool
	base  string
	token string
	http  *http.Client
}

// Run executes scry-cli and returns its exit code.
func Run(env Env) int {
	if env.Getenv == nil {
		env.Getenv = os.Getenv
	}
	r := &run{env: env}
	// A copy, so the redirect policy below is the client's own and an
	// injected client (a test's) is never changed.
	c := http.Client{Timeout: 90 * time.Second}
	if env.HTTP != nil {
		c = *env.HTTP
	}
	inner := c.CheckRedirect
	c.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if err := r.checkRedirect(req, via); err != nil {
			return err
		}
		if inner != nil {
			return inner(req, via)
		}
		return nil
	}
	r.http = &c
	err := r.main()
	if err == nil {
		return ExitOK
	}
	var f *fail
	if !errors.As(err, &f) {
		f = &fail{code: ExitFailure, msg: err.Error()}
	}
	r.report(f)
	return f.code
}

// report says why a run failed, on stderr. The token is never part of a
// message; redact makes sure of it whatever the server or the network
// stack put in one.
func (r *run) report(f *fail) {
	msg := r.redact(f.msg)
	if r.json {
		out := map[string]any{}
		if len(f.body) > 0 {
			_ = json.Unmarshal([]byte(r.redact(string(f.body))), &out)
		}
		out["error"] = msg
		out["exit"] = f.code
		if f.status != 0 {
			out["status"] = f.status
		}
		raw, _ := json.Marshal(out)
		fmt.Fprintln(r.env.Stderr, string(raw))
		return
	}
	fmt.Fprintln(r.env.Stderr, "scry-cli: "+msg)
	if f.code == ExitUsage {
		fmt.Fprintln(r.env.Stderr, `Run "scry-cli --help" for usage.`)
	}
}

func (r *run) redact(s string) string {
	if r.token != "" {
		s = strings.ReplaceAll(s, r.token, "[token]")
	}
	return s
}

func (r *run) main() error {
	// Global flags may sit anywhere on the line, except where a command's
	// flag is waiting for its value: an answer of "--json" is an answer.
	var args []string
	urlFlag := ""
	help := false
	in := r.env.Args
	for i := 0; i < len(in); i++ {
		a := in[i]
		switch {
		case a == "--":
			args = append(args, in[i:]...)
			i = len(in)
		case takesValue[strings.TrimLeft(a, "-")] && strings.HasPrefix(a, "-") && i+1 < len(in):
			args = append(args, a, in[i+1])
			i++
		case a == "--json" || a == "-json":
			r.json = true
		case a == "--url" || a == "-url":
			if i+1 >= len(in) {
				return usageErr("--url needs a value")
			}
			i++
			urlFlag = in[i]
		case strings.HasPrefix(a, "--url="):
			urlFlag = strings.TrimPrefix(a, "--url=")
		case a == "-h" || a == "--help" || a == "-help":
			help = true
		default:
			args = append(args, a)
		}
	}
	if len(args) == 0 && !help {
		return usageErr("no command given")
	}
	if len(args) == 0 || args[0] == "help" {
		if len(args) > 1 {
			return r.help(args[1])
		}
		fmt.Fprint(r.env.Stdout, usage)
		return nil
	}
	cmd, rest := args[0], args[1:]
	if help {
		return r.help(cmd)
	}
	if cmd == "version" {
		if r.json {
			return r.emit(map[string]string{"version": Version})
		}
		fmt.Fprintln(r.env.Stdout, "scry-cli "+Version)
		return nil
	}
	if cmd == "mcp" {
		if len(rest) != 0 {
			return usageErr("mcp takes no arguments: it reads SCRY_URL and SCRY_API_TOKEN, then serves MCP on stdin and stdout")
		}
		if err := r.configure(urlFlag, true); err != nil {
			return err
		}
		return r.serveMCP(urlFlag)
	}
	commands := map[string]func([]string) error{
		"health": r.health, "stats": r.stats, "ideas": r.ideas, "items": r.items, "removed": r.removed,
		"shelf": r.shelf, "due": r.due, "review": r.review, "again": r.again, "explain": r.explain, "export": r.export,
	}
	fn, ok := commands[cmd]
	if !ok {
		return usageErr("unknown command %q", cmd)
	}
	if err := r.configure(urlFlag, cmd != "health"); err != nil {
		return err
	}
	return fn(rest)
}

func (r *run) help(cmd string) error {
	h, ok := commandHelp[cmd]
	if !ok {
		return usageErr("unknown command %q", cmd)
	}
	fmt.Fprint(r.env.Stdout, h)
	return nil
}

// configure reads where the server is and, when the command needs one,
// the token. A plain-http server is only accepted on this machine, so a
// token is never sent in the clear across a network by accident;
// SCRY_ALLOW_HTTP=1 allows it (a private network, a container link).
func (r *run) configure(urlFlag string, needToken bool) error {
	base := urlFlag
	if base == "" {
		base = r.env.Getenv("SCRY_URL")
	}
	if base == "" {
		return usageErr("SCRY_URL is not set: point it at your Scry server, e.g. SCRY_URL=https://scry.example.com")
	}
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return usageErr("SCRY_URL must be an http(s) URL like https://scry.example.com")
	}
	if u.User != nil {
		return usageErr("SCRY_URL must not carry credentials; the token goes in SCRY_API_TOKEN")
	}
	u.Path, u.RawQuery, u.Fragment = strings.TrimRight(u.Path, "/"), "", ""
	r.base = u.String()
	if !needToken {
		return nil
	}
	r.token = strings.TrimSpace(r.env.Getenv("SCRY_API_TOKEN"))
	if r.token == "" {
		return usageErr("SCRY_API_TOKEN is not set: create a token in Settings → API Tokens and export it")
	}
	if u.Scheme == "http" && !loopback(u.Hostname()) && r.env.Getenv("SCRY_ALLOW_HTTP") != "1" {
		return usageErr("refusing to send the API token over plain http to %s; use https, or set SCRY_ALLOW_HTTP=1 on a network you trust", u.Hostname())
	}
	return nil
}

func loopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// maxRedirects is how many redirects one request follows, as net/http's
// default does.
const maxRedirects = 10

// redirectRefused is a redirect the token must not follow.
type redirectRefused struct{ from, to string }

func (e *redirectRefused) Error() string {
	return fmt.Sprintf("refusing to follow a redirect from %s to %s with the API token: it is only ever sent to the server in SCRY_URL, never to another host or port and never from https to plain http. If the server has moved, set SCRY_URL to its new address", e.from, e.to)
}

// checkRedirect is the transport policy configure applies to SCRY_URL,
// applied again to every redirect hop while a token is held, before the
// hop is requested (net/http copies the Authorization header onto a
// redirect to the same host, whatever its scheme). Each hop is judged
// against the request just before it, so a hop that was allowed (an
// upgrade to https) never widens what a later hop may do:
//
//   - http to https: the same host, upgraded. It can happen once, since
//     nothing after an https hop is plain http again.
//   - https to https: the same origin exactly (host and port, 443 when
//     none is written). Another port is another server.
//   - https to http: never, whatever SCRY_ALLOW_HTTP says.
//   - http to http: the same origin exactly, under configure's own http
//     rule (this machine, or SCRY_ALLOW_HTTP=1).
//
// Anything else stops the request there, with nothing sent to the new
// address. Pointing SCRY_URL at the new address is the explicit opt-in,
// under configure's own http rules.
func (r *run) checkRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= maxRedirects {
		return fmt.Errorf("stopped after %d redirects", maxRedirects)
	}
	if r.token == "" {
		return nil
	}
	to, prev := req.URL, via[len(via)-1].URL
	refused := &redirectRefused{from: originOf(prev), to: originOf(to)}
	sameHost := strings.EqualFold(to.Hostname(), prev.Hostname())
	from, next := strings.ToLower(prev.Scheme), strings.ToLower(to.Scheme)
	switch {
	case from == "http" && next == "https":
		if !sameHost {
			return refused
		}
	case from == "https" && next == "https":
		if originOf(to) != originOf(prev) {
			return refused
		}
	case from == "http" && next == "http":
		if originOf(to) != originOf(prev) {
			return refused
		}
		if !loopback(to.Hostname()) && r.env.Getenv("SCRY_ALLOW_HTTP") != "1" {
			return refused
		}
	default:
		// https to http, or a scheme that is neither.
		return refused
	}
	return nil
}

// originOf is a URL's scheme, host and port, the port always spelled out,
// so https://h and https://h:443 are one origin.
func originOf(u *url.URL) string {
	port := u.Port()
	if port == "" {
		switch strings.ToLower(u.Scheme) {
		case "https":
			port = "443"
		case "http":
			port = "80"
		}
	}
	return strings.ToLower(u.Scheme) + "://" + net.JoinHostPort(strings.ToLower(u.Hostname()), port)
}

// call makes one API request and returns the response body of a 2xx.
// Anything else is a *fail with the exit code for its status.
func (r *run) call(method, path string, body any) ([]byte, error) {
	var rd io.Reader
	if body != nil {
		raw, ok := body.([]byte)
		if !ok {
			var err error
			if raw, err = json.Marshal(body); err != nil {
				return nil, err
			}
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, r.base+path, rd)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "scry-cli/"+Version)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if r.token != "" {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}
	resp, err := r.http.Do(req)
	if rr := (*redirectRefused)(nil); errors.As(err, &rr) {
		return nil, &fail{code: ExitUsage, msg: rr.Error()}
	}
	if err != nil {
		return nil, &fail{code: ExitUnavailable, msg: "cannot reach " + r.base + ": " + netReason(err)}
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return nil, &fail{code: ExitUnavailable, msg: "reading the answer from " + r.base + " failed: " + netReason(err)}
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return raw, nil
	}
	f := &fail{code: exitFor(resp.StatusCode), status: resp.StatusCode, msg: fmt.Sprintf("the server answered %d %s", resp.StatusCode, http.StatusText(resp.StatusCode))}
	var e struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(raw, &e) == nil && e.Error != "" {
		f.msg, f.body = e.Error, raw
	}
	return nil, f
}

// netReason is a network error without the request line Go puts in front
// of it (the URL is already in the message).
func netReason(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		return ue.Err.Error()
	}
	return err.Error()
}

func exitFor(status int) int {
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return ExitAuth
	case status == http.StatusNotFound:
		return ExitNotFound
	case status == http.StatusPaymentRequired:
		return ExitPlan
	case status == http.StatusBadRequest || status == http.StatusConflict || status == http.StatusUnprocessableEntity:
		return ExitRefused
	case status >= 500:
		return ExitUnavailable
	}
	return ExitFailure
}

// emit prints a value as one line of JSON on stdout.
func (r *run) emit(v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(r.env.Stdout, string(raw))
	return err
}

// answer runs one request. Under --json the API's body is the output,
// re-encoded on one line; otherwise text renders it for a person.
func (r *run) answer(method, path string, body any, text func(m map[string]any)) error {
	raw, err := r.call(method, path, body)
	if err != nil {
		return err
	}
	var m map[string]any
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	if err := dec.Decode(&m); err != nil {
		return &fail{code: ExitFailure, msg: "the server's answer was not JSON"}
	}
	if r.json {
		var buf bytes.Buffer
		if err := json.Compact(&buf, raw); err != nil {
			return err
		}
		_, err := fmt.Fprintln(r.env.Stdout, buf.String())
		return err
	}
	text(m)
	return nil
}

// Reading the API's JSON without a struct per response.

func sub(m map[string]any, key string) map[string]any {
	v, _ := m[key].(map[string]any)
	return v
}

func arr(m map[string]any, key string) []map[string]any {
	l, _ := m[key].([]any)
	out := make([]map[string]any, 0, len(l))
	for _, v := range l {
		if o, ok := v.(map[string]any); ok {
			out = append(out, o)
		}
	}
	return out
}

func str(m map[string]any, key string) string {
	switch v := m[key].(type) {
	case string:
		return v
	case json.Number:
		return v.String()
	case bool:
		return strconv.FormatBool(v)
	}
	return ""
}

func truthy(m map[string]any, key string) bool {
	b, _ := m[key].(bool)
	return b
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

func (r *run) printf(format string, args ...any) { fmt.Fprintf(r.env.Stdout, format, args...) }

// flags parses a command's flags wherever they sit among its arguments
// and returns what is left, in order.
func flags(fs *flag.FlagSet, args []string) ([]string, error) {
	fs.SetOutput(io.Discard)
	var rest []string
	for {
		if err := fs.Parse(args); err != nil {
			return nil, usageErr("%v", err)
		}
		args = fs.Args()
		if len(args) == 0 {
			return rest, nil
		}
		rest = append(rest, args[0])
		args = args[1:]
	}
}

// id reads a positive whole number: a card, idea or review id.
func id(what, s string) (string, error) {
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		return "", usageErr("%s must be a number like 12, not %q", what, s)
	}
	return strconv.FormatInt(n, 10), nil
}

func oneID(what string, args []string) (string, error) {
	if len(args) != 1 {
		return "", usageErr("give exactly one %s", what)
	}
	return id(what, args[0])
}

// multi is a flag that may be given more than once.
type multi []string

func (m *multi) String() string     { return strings.Join(*m, ",") }
func (m *multi) Set(v string) error { *m = append(*m, v); return nil }

func (r *run) health(args []string) error {
	if len(args) != 0 {
		return usageErr("health takes no arguments")
	}
	raw, err := r.call("GET", "/healthz", nil)
	var f *fail
	if errors.As(err, &f) && f.status == http.StatusServiceUnavailable {
		f.msg = "the server is up but unhealthy: its database cannot be written"
		return f
	}
	if err != nil {
		return err
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil || m["status"] != "ok" {
		return &fail{code: ExitUnavailable, msg: r.base + " did not answer like a Scry server"}
	}
	if r.json {
		var buf bytes.Buffer
		_ = json.Compact(&buf, raw)
		_, err := fmt.Fprintln(r.env.Stdout, buf.String())
		return err
	}
	r.printf("ok · database %s · mode %s · build %s\n", str(m, "database"), str(m, "mode"), str(m, "build_sha"))
	return nil
}

func (r *run) stats(args []string) error {
	if len(args) != 0 {
		return usageErr("stats takes no arguments")
	}
	return r.answer("GET", "/api/v1/stats", nil, func(m map[string]any) {
		l, lib, rv, nc, plan := sub(m, "learner"), sub(m, "library"), sub(m, "reviews"), sub(m, "new_cards"), sub(m, "plan")
		all, today, week := sub(rv, "all"), sub(rv, "today"), sub(rv, "last_7_days")
		r.printf("learner  %s (%s, %s) · token %q\n", str(l, "email"), str(l, "timezone"), str(l, "day"), str(sub(m, "token"), "name"))
		r.printf("library  %s cards in %s ideas · %s due today · %s new · %s held\n", str(lib, "items"), str(lib, "ideas"), str(lib, "due_today"), str(lib, "new"), str(lib, "held"))
		if next := str(lib, "next_due_at"); next != "" {
			r.printf("next due %s\n", next)
		}
		r.printf("reviews  %s in all: %s correct, %s almost, %s incorrect · today %s · last 7 days %s\n",
			str(all, "total"), str(all, "correct"), str(all, "almost"), str(all, "incorrect"), str(today, "total"), str(week, "total"))
		r.printf("new      %s of %s new cards presented today\n", str(nc, "presented_today"), str(nc, "daily_limit"))
		access := "no access"
		if truthy(plan, "access") {
			access = "active"
		}
		left := "?"
		if n, err := strconv.ParseInt(str(plan, "allowance_left_micros"), 10, 64); err == nil {
			left = fmt.Sprintf("$%.2f", float64(n)/1e6)
		}
		r.printf("plan     %s (%s) · allowance left %s · period ends %s\n", str(plan, "status"), access, left, str(plan, "period_end"))
		if s := sub(m, "session"); s != nil {
			r.printf("session  %s of %s reviewed\n", str(s, "reviewed"), str(s, "total"))
		}
	})
}

func (r *run) ideas(args []string) error {
	if len(args) > 0 {
		switch args[0] {
		case "get":
			n, err := oneID("idea id", args[1:])
			if err != nil {
				return err
			}
			return r.answer("GET", "/api/v1/ideas/"+n, nil, func(m map[string]any) {
				i := sub(m, "idea")
				r.printf("%s  %s %s\n", str(i, "id"), str(i, "number"), str(i, "title"))
				if s := str(i, "summary"); s != "" {
					r.printf("  %s\n", s)
				}
				for _, o := range arr(m, "related_ideas") {
					r.printf("  related: %s %s\n", str(o, "id"), str(o, "title"))
				}
				for _, o := range arr(m, "resources") {
					r.printf("  resource: [%s] %s %s\n", str(o, "kind"), str(o, "title"), str(o, "url"))
				}
				r.itemTable(arr(m, "items"))
			})
		case "delete", "remove":
			n, err := oneID("idea id", args[1:])
			if err != nil {
				return err
			}
			return r.answer("DELETE", "/api/v1/ideas/"+n, nil, func(m map[string]any) {
				r.printf("Removed idea %s and its cards. Restore within %s days: scry-cli ideas restore %s\n", n, str(m, "restorable_days"), n)
			})
		case "restore":
			n, err := oneID("idea id", args[1:])
			if err != nil {
				return err
			}
			return r.answer("POST", "/api/v1/ideas/"+n+"/restore", nil, func(m map[string]any) { r.printf("Restored idea %s.\n", n) })
		case "list":
			args = args[1:]
		}
	}
	fs := flag.NewFlagSet("ideas", flag.ContinueOnError)
	q := fs.String("q", "", "words the title or summary must hold")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("ideas: unexpected %q (try: ideas, ideas --q WORDS, ideas get ID)", rest[0])
	}
	path := "/api/v1/ideas"
	if *q != "" {
		path += "?q=" + url.QueryEscape(*q)
	}
	return r.answer("GET", path, nil, func(m map[string]any) {
		tw := tabwriter.NewWriter(r.env.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "ID\t#\tIDEA\tCARDS")
		for _, i := range arr(m, "ideas") {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", str(i, "id"), str(i, "number"), oneLine(str(i, "title")), str(i, "items"))
		}
		tw.Flush()
	})
}

// itemTable prints cards as Library lists them.
func (r *run) itemTable(items []map[string]any) {
	tw := tabwriter.NewWriter(r.env.Stdout, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "ID\tDUE\tIDEA\tQUESTION\tANSWER")
	for _, it := range items {
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", str(it, "id"), str(sub(it, "schedule"), "due"), oneLine(str(it, "idea")), oneLine(str(it, "question")), oneLine(str(it, "answer")))
	}
	tw.Flush()
}

func (r *run) listItems(query url.Values) error {
	path := "/api/v1/items"
	if len(query) > 0 {
		path += "?" + query.Encode()
	}
	return r.answer("GET", path, nil, func(m map[string]any) {
		items := arr(m, "items")
		r.itemTable(items)
		r.printf("%d of %s cards\n", len(items), str(m, "total"))
	})
}

func (r *run) items(args []string) error {
	if len(args) == 0 {
		return usageErr("items needs a subcommand: list, search, get, add, edit, delete, restore or snooze")
	}
	verb, args := args[0], args[1:]
	switch verb {
	case "list":
		fs := flag.NewFlagSet("items list", flag.ContinueOnError)
		idea := fs.Int64("idea", 0, "only this idea")
		due := fs.Bool("due", false, "only what is due today")
		limit := fs.Int("limit", 0, "page size (50; at most 200)")
		offset := fs.Int("offset", 0, "skip this many")
		q := fs.String("q", "", "search words")
		rest, err := flags(fs, args)
		if err != nil {
			return err
		}
		if len(rest) != 0 {
			return usageErr("items list: unexpected %q (to search: items search WORDS)", rest[0])
		}
		if *idea < 0 || *limit < 0 || *offset < 0 {
			return usageErr("--idea, --limit and --offset are 0 or more")
		}
		query := url.Values{}
		if *idea != 0 {
			query.Set("idea", strconv.FormatInt(*idea, 10))
		}
		if *due {
			query.Set("due", "1")
		}
		if *limit != 0 {
			query.Set("limit", strconv.Itoa(*limit))
		}
		if *offset != 0 {
			query.Set("offset", strconv.Itoa(*offset))
		}
		if *q != "" {
			query.Set("q", *q)
		}
		return r.listItems(query)
	case "search":
		fs := flag.NewFlagSet("items search", flag.ContinueOnError)
		limit := fs.Int("limit", 0, "page size (50; at most 200)")
		rest, err := flags(fs, args)
		if err != nil {
			return err
		}
		if len(rest) == 0 {
			return usageErr("items search needs words to look for")
		}
		query := url.Values{"q": {strings.Join(rest, " ")}}
		if *limit > 0 {
			query.Set("limit", strconv.Itoa(*limit))
		}
		return r.listItems(query)
	case "get":
		n, err := oneID("card id", args)
		if err != nil {
			return err
		}
		return r.answer("GET", "/api/v1/items/"+n, nil, func(m map[string]any) {
			r.card(sub(m, "item"))
			c := sub(m, "reviews")
			r.printf("reviews:  %s · %s correct · %s almost · %s incorrect\n", str(c, "total"), str(c, "correct"), str(c, "almost"), str(c, "incorrect"))
			if truthy(m, "struggling") {
				r.printf("repeated miss: this card keeps being missed\n")
			}
			for _, h := range arr(m, "history") {
				r.printf("  %s  review %s  %s: %s\n", str(h, "at"), str(h, "id"), str(h, "verdict"), oneLine(str(h, "reason")))
			}
			for _, o := range arr(m, "related") {
				r.printf("related:  %s  %s (%s)\n", str(o, "id"), oneLine(str(o, "question")), str(o, "due"))
			}
			for _, o := range arr(m, "resources") {
				r.printf("resource: [%s] %s %s\n", str(o, "kind"), str(o, "title"), str(o, "url"))
			}
		})
	case "add":
		return r.itemsAdd(args)
	case "edit":
		return r.itemsEdit(args)
	case "delete", "remove":
		n, err := oneID("card id", args)
		if err != nil {
			return err
		}
		return r.answer("DELETE", "/api/v1/items/"+n, nil, func(m map[string]any) {
			r.printf("Removed card %s. Restore within %s days: scry-cli items restore %s\n", n, str(m, "restorable_days"), n)
		})
	case "restore":
		n, err := oneID("card id", args)
		if err != nil {
			return err
		}
		return r.answer("POST", "/api/v1/items/"+n+"/restore", nil, func(m map[string]any) { r.printf("Restored card %s.\n", n) })
	case "snooze":
		n, err := oneID("card id", args)
		if err != nil {
			return err
		}
		return r.answer("POST", "/api/v1/items/"+n+"/snooze", nil, func(m map[string]any) {
			r.printf("Snoozed card %s until tomorrow (%s).\n", n, str(sub(sub(m, "item"), "schedule"), "due_at"))
		})
	}
	return usageErr("unknown items subcommand %q (list, search, get, add, edit, delete, restore, snooze)", verb)
}

// card prints one card in full.
func (r *run) card(it map[string]any) {
	s := sub(it, "schedule")
	r.printf("card %s · %s (idea %s)\n", str(it, "id"), str(it, "idea"), str(it, "idea_id"))
	r.printf("question: %s\n", str(it, "question"))
	r.printf("answer:   %s\n", str(it, "answer"))
	exact := ""
	if truthy(it, "exact") {
		exact = " · judged word for word"
	}
	r.printf("schedule: %s (%s) · %s reps · %s lapses%s\n", str(s, "due"), str(s, "due_at"), str(s, "reps"), str(s, "lapses"), exact)
}

func (r *run) itemsAdd(args []string) error {
	fs := flag.NewFlagSet("items add", flag.ContinueOnError)
	question := fs.String("question", "", "the question")
	answer := fs.String("answer", "", "the correct answer")
	idea := fs.String("idea", "", "the idea it belongs to (existing or new)")
	summary := fs.String("summary", "", "a line about the idea")
	source := fs.String("source", "", "where the cards come from")
	exact := fs.Bool("exact", false, "judge word for word")
	file := fs.String("file", "", "a JSON file of cards, or - for stdin")
	var tags, related multi
	fs.Var(&tags, "tag", "a related tag (repeatable)")
	fs.Var(&related, "related-idea", "the title of a related idea (repeatable)")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("items add: unexpected %q", rest[0])
	}
	var body any
	if *file != "" {
		if *question != "" || *answer != "" || *idea != "" {
			return usageErr("items add: give --file or --question/--answer/--idea, not both")
		}
		raw, err := r.readFile(*file)
		if err != nil {
			return err
		}
		// A bare list of cards is wrapped into the request body.
		if trimmed := bytes.TrimSpace(raw); len(trimmed) > 0 && trimmed[0] == '[' {
			wrapped := map[string]any{"items": json.RawMessage(trimmed)}
			if *source != "" {
				wrapped["source"] = *source
			}
			body = wrapped
		} else {
			body = raw
		}
	} else {
		if *question == "" || *answer == "" || *idea == "" {
			return usageErr("items add needs --question, --answer and --idea (or --file)")
		}
		item := map[string]any{"question": *question, "answer": *answer, "idea": *idea}
		if *summary != "" {
			item["summary"] = *summary
		}
		if *exact {
			item["exact"] = true
		}
		if len(tags) > 0 {
			item["relatedTags"] = []string(tags)
		}
		if len(related) > 0 {
			item["relatedIdeas"] = []string(related)
		}
		req := map[string]any{"items": []any{item}}
		if *source != "" {
			req["source"] = *source
		}
		body = req
	}
	return r.answer("POST", "/api/v1/items", body, func(m map[string]any) {
		var ids []string
		if l, ok := m["ids"].([]any); ok {
			for _, v := range l {
				ids = append(ids, fmt.Sprint(v))
			}
		}
		r.printf("Added %s to the library: %s\n", plural(str(m, "added"), "card"), strings.Join(ids, " "))
	})
}

func plural(n, word string) string {
	if n == "1" {
		return n + " " + word
	}
	return n + " " + word + "s"
}

func (r *run) readFile(name string) ([]byte, error) {
	if name == "-" {
		if r.env.Stdin == nil {
			return nil, usageErr("nothing on stdin")
		}
		return io.ReadAll(io.LimitReader(r.env.Stdin, 4<<20))
	}
	raw, err := os.ReadFile(name)
	if err != nil {
		return nil, usageErr("cannot read %s: %v", name, errors.Unwrap(err))
	}
	return raw, nil
}

func (r *run) itemsEdit(args []string) error {
	fs := flag.NewFlagSet("items edit", flag.ContinueOnError)
	question := fs.String("question", "", "the new question")
	answer := fs.String("answer", "", "the new correct answer")
	idea := fs.String("idea", "", "the idea to move it to (existing or new)")
	exact := fs.Bool("exact", false, "judge word for word (--exact=false to stop)")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	n, err := oneID("card id", rest)
	if err != nil {
		return err
	}
	body := map[string]any{}
	fs.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "question":
			body["question"] = *question
		case "answer":
			body["answer"] = *answer
		case "idea":
			body["idea"] = *idea
		case "exact":
			body["exact"] = *exact
		}
	})
	if len(body) == 0 {
		return usageErr("items edit needs at least one of --question, --answer, --idea or --exact")
	}
	return r.answer("PATCH", "/api/v1/items/"+n, body, func(m map[string]any) {
		r.printf("Saved.\n")
		r.card(sub(m, "item"))
	})
}

func (r *run) removed(args []string) error {
	if len(args) != 0 {
		return usageErr("removed takes no arguments")
	}
	return r.answer("GET", "/api/v1/removed", nil, func(m map[string]any) {
		rows := arr(m, "removed")
		if len(rows) == 0 {
			r.printf("Nothing removed in the last %s days.\n", str(m, "restorable_days"))
			return
		}
		tw := tabwriter.NewWriter(r.env.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "KIND\tID\tREMOVED\tTITLE\tDETAIL")
		for _, o := range rows {
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\n", str(o, "kind"), str(o, "id"), str(o, "removed_at"), oneLine(str(o, "title")), str(o, "detail"))
		}
		tw.Flush()
	})
}

func (r *run) shelf(args []string) error {
	if len(args) > 0 && args[0] == "add" {
		if len(args) != 2 {
			return usageErr("shelf add needs one starter set's slug (see: scry-cli shelf)")
		}
		return r.answer("POST", "/api/v1/starter-sets/"+url.PathEscape(args[1]), nil, func(m map[string]any) {
			if truthy(m, "added") {
				r.printf("Added %s: %s cards (idea %s).\n", str(m, "slug"), str(m, "cards"), str(m, "idea_id"))
			} else {
				r.printf("%s is already in the library (idea %s).\n", str(m, "slug"), str(m, "idea_id"))
			}
		})
	}
	if len(args) > 0 && args[0] == "list" {
		args = args[1:]
	}
	if len(args) != 0 {
		return usageErr("shelf: unexpected %q (try: shelf, shelf add SLUG)", args[0])
	}
	return r.answer("GET", "/api/v1/starter-sets", nil, func(m map[string]any) {
		tw := tabwriter.NewWriter(r.env.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(tw, "SLUG\tCARDS\tADDED\tTITLE")
		for _, o := range arr(m, "sets") {
			added := ""
			if truthy(o, "added") {
				added = "yes"
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\n", str(o, "slug"), str(o, "cards"), added, str(o, "title"))
		}
		tw.Flush()
	})
}

// waiting prints the card waiting for an answer.
func (r *run) waiting(lead string, c map[string]any) {
	place := ""
	if d := str(c, "deck"); d != "" {
		place = " [" + d + "]"
	}
	if l := str(c, "label"); l != "" {
		place += " (" + l + ")"
	}
	r.printf("%s card %s%s\n  %s\n", lead, str(c, "id"), place, str(c, "question"))
	r.printf("Answer it: scry-cli review %s --answer \"...\"\n", str(c, "id"))
}

func (r *run) due(args []string) error {
	fs := flag.NewFlagSet("due", flag.ContinueOnError)
	idea := fs.Int64("idea", 0, "study only this idea")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 || *idea < 0 {
		return usageErr("due takes only --idea ID")
	}
	path := "/api/v1/due"
	if *idea != 0 {
		path += "?idea=" + strconv.FormatInt(*idea, 10)
	}
	return r.answer("GET", path, nil, func(m map[string]any) {
		s := sub(m, "session")
		if s == nil {
			r.printf("Nothing to study now. %s\n", str(m, "message"))
			r.printf("%s cards in the library · %s due today\n", str(m, "library"), str(m, "due_today"))
			return
		}
		r.printf("Session %s: %s of %s reviewed · %s due today\n", str(s, "id"), str(s, "reviewed"), str(s, "total"), str(m, "due_today"))
		cur := sub(m, "current")
		r.againHint(m)
		if cur == nil {
			r.printf("No card is waiting.\n")
			return
		}
		r.waiting("Waiting:", cur)
		var after []string
		for _, c := range arr(m, "queue") {
			if str(c, "id") != str(cur, "id") {
				after = append(after, str(c, "id"))
			}
		}
		if len(after) > 0 {
			r.printf("Then: %s\n", strings.Join(after, " "))
		}
	})
}

// answerFlags reads a command's card id and its answer: --answer TEXT, or
// --answer-file FILE (- for stdin).
func (r *run) answerFlags(cmd string, args []string) (id int64, answer string, err error) {
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	text := fs.String("answer", "", "your answer")
	file := fs.String("answer-file", "", "a file holding your answer, or - for stdin")
	rest, err := flags(fs, args)
	if err != nil {
		return 0, "", err
	}
	n, err := oneID("card id", rest)
	if err != nil {
		return 0, "", err
	}
	given := map[string]bool{}
	fs.Visit(func(f *flag.Flag) { given[f.Name] = true })
	switch {
	case given["answer"] && given["answer-file"]:
		return 0, "", usageErr("%s: give --answer or --answer-file, not both", cmd)
	case given["answer-file"]:
		raw, err := r.readFile(*file)
		if err != nil {
			return 0, "", err
		}
		*text = string(raw)
	case !given["answer"]:
		return 0, "", usageErr("%s needs --answer TEXT (or --answer-file FILE; --answer \"\" submits no answer)", cmd)
	}
	id, _ = strconv.ParseInt(n, 10, 64)
	return id, *text, nil
}

// againHint says so when "Again" is on offer for an exact text.
func (r *run) againHint(m map[string]any) {
	if a := sub(m, "again"); a != nil {
		r.printf("  try it again (practice): scry-cli again %s --answer \"...\"\n", str(a, "item_id"))
	}
}

// judgment prints a judged answer and where Study stands after it.
func (r *run) judgment(m map[string]any) {
	rv, s := sub(m, "review"), sub(m, "schedule")
	verdict := str(rv, "verdict")
	if verdict != "" {
		verdict = strings.ToUpper(verdict[:1]) + verdict[1:]
	}
	switch {
	case truthy(m, "already_reviewed"):
		r.printf("Already answered (review %s); not judged again.\n", str(rv, "id"))
	case truthy(rv, "practice"):
		r.printf("Practice: the schedule did not move.\n")
	}
	r.printf("%s. %s\n", verdict, oneLine(str(rv, "reason")))
	you := str(rv, "answer")
	if strings.TrimSpace(you) == "" {
		you = "(no answer given)"
	}
	r.printf("  you wrote: %s\n  correct:   %s\n", oneLine(you), oneLine(str(m, "expected")))
	if s != nil {
		r.printf("  next review %s (%s)\n", str(s, "due"), str(s, "due_at"))
	}
	if truthy(rv, "explainable") {
		r.printf("  ask why: scry-cli explain %s\n", str(rv, "id"))
	}
	r.againHint(m)
	if next := sub(m, "next"); next != nil {
		r.waiting("Next:", next)
		return
	}
	sess := sub(m, "session")
	r.printf("Done. %s reviewed · %s still due today\n", str(sess, "reviewed"), str(m, "due_today"))
}

func (r *run) review(args []string) error {
	itemID, answer, err := r.answerFlags("review", args)
	if err != nil {
		return err
	}
	return r.answer("POST", "/api/v1/reviews", map[string]any{"item_id": itemID, "answer": answer}, r.judgment)
}

// again is "Again" on an exact text just answered: one more attempt, as
// practice.
func (r *run) again(args []string) error {
	itemID, answer, err := r.answerFlags("again", args)
	if err != nil {
		return err
	}
	return r.answer("POST", "/api/v1/items/"+strconv.FormatInt(itemID, 10)+"/again", map[string]any{"answer": answer}, r.judgment)
}

func (r *run) explain(args []string) error {
	fs := flag.NewFlagSet("explain", flag.ContinueOnError)
	item := fs.Int64("item", 0, "explain this card's latest review")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	var reviewID string
	switch {
	case *item > 0 && len(rest) == 0:
		raw, err := r.call("GET", "/api/v1/items/"+strconv.FormatInt(*item, 10), nil)
		if err != nil {
			return err
		}
		var m struct {
			History []struct {
				ID int64 `json:"id"`
			} `json:"history"`
		}
		if err := json.Unmarshal(raw, &m); err != nil {
			return err
		}
		if len(m.History) == 0 {
			return &fail{code: ExitNotFound, msg: fmt.Sprintf("card %d has no review to explain yet", *item)}
		}
		reviewID = strconv.FormatInt(m.History[0].ID, 10)
	case *item == 0:
		if reviewID, err = oneID("review id", rest); err != nil {
			return err
		}
	default:
		return usageErr("explain takes a review id, or --item ID, not both")
	}
	return r.answer("POST", "/api/v1/reviews/"+reviewID+"/explain", nil, func(m map[string]any) {
		r.printf("%s\n", str(m, "text"))
	})
}

func (r *run) export(args []string) error {
	fs := flag.NewFlagSet("export", flag.ContinueOnError)
	format := fs.String("format", "json", "json, md or csv")
	rest, err := flags(fs, args)
	if err != nil {
		return err
	}
	if len(rest) != 0 {
		return usageErr("export takes only --format json|md|csv")
	}
	switch *format {
	case "json", "md", "markdown", "csv":
	default:
		return usageErr("--format is json, md or csv")
	}
	if r.json && *format != "json" {
		return usageErr("--json prints JSON; use --format json with it, or drop --json for %s", *format)
	}
	raw, err := r.call("GET", "/api/v1/export?format="+*format, nil)
	if err != nil {
		return err
	}
	if r.json {
		var buf bytes.Buffer
		if err := json.Compact(&buf, raw); err != nil {
			return err
		}
		raw = append(buf.Bytes(), '\n')
	}
	_, err = r.env.Stdout.Write(raw)
	return err
}
