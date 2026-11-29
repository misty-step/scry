package cli_test

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"scry/internal/cli"
	"scry/internal/srs"
)

// [AX-3] scry-cli mcp: Scry as an agent's own tools. A conforming MCP stdio
// client (this file's mcpClient: JSON-RPC 2.0, one message per line) on
// scry-cli mcp's stdin and stdout, against the real server handler.

// mcpClient drives one scry-cli mcp session.
type mcpClient struct {
	t      *testing.T
	stdin  *io.PipeWriter
	lines  chan string
	stdout *lockedBuffer // everything it printed on stdout
	stderr *lockedBuffer
	done   chan int
	nextID int
}

// startMCP runs scry-cli mcp with this environment (and HTTP client,
// when one is given) on pipes.
func startMCP(t *testing.T, env map[string]string, client *http.Client, args ...string) *mcpClient {
	t.Helper()
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	c := &mcpClient{t: t, stdin: inW, lines: make(chan string, 64), stdout: &lockedBuffer{}, stderr: &lockedBuffer{}, done: make(chan int, 1)}
	go func() {
		code := cli.Run(cli.Env{Args: append([]string{"mcp"}, args...), Getenv: func(k string) string { return env[k] }, Stdin: inR, Stdout: outW, Stderr: c.stderr, HTTP: client})
		outW.Close()
		c.done <- code
	}()
	go func() {
		rd := bufio.NewReader(io.TeeReader(outR, c.stdout))
		for {
			line, err := rd.ReadString('\n')
			if line != "" {
				c.lines <- line
			}
			if err != nil {
				close(c.lines)
				return
			}
		}
	}()
	t.Cleanup(func() { inW.Close() })
	return c
}

func (w *world) mcp(token string) *mcpClient {
	return startMCP(w.t, map[string]string{"SCRY_URL": w.srv.URL, "SCRY_API_TOKEN": token}, nil)
}

func (c *mcpClient) sendRaw(line string) {
	c.t.Helper()
	if _, err := io.WriteString(c.stdin, line+"\n"); err != nil {
		c.t.Fatalf("writing to scry-cli mcp: %v", err)
	}
}

func (c *mcpClient) send(msg any) {
	c.t.Helper()
	raw, err := json.Marshal(msg)
	if err != nil {
		c.t.Fatal(err)
	}
	c.sendRaw(string(raw))
}

// recv is the next message on stdout: exactly one JSON-RPC 2.0 object on
// its own line.
func (c *mcpClient) recv() map[string]any {
	c.t.Helper()
	select {
	case line, ok := <-c.lines:
		if !ok {
			c.t.Fatalf("scry-cli mcp closed stdout (stderr %q)", c.stderr.String())
		}
		if !strings.HasSuffix(line, "\n") || strings.Count(line, "\n") != 1 {
			c.t.Fatalf("a message must be one line: %q", line)
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			c.t.Fatalf("stdout carried something that is not a JSON-RPC message: %q", line)
		}
		if m["jsonrpc"] != "2.0" {
			c.t.Fatalf(`message without "jsonrpc": "2.0": %s`, line)
		}
		return m
	case <-time.After(20 * time.Second):
		c.t.Fatalf("no answer from scry-cli mcp (stderr %q)", c.stderr.String())
	}
	return nil
}

// request sends one request and returns its response, which must carry
// the same id.
func (c *mcpClient) request(method string, params any) map[string]any {
	c.t.Helper()
	c.nextID++
	msg := map[string]any{"jsonrpc": "2.0", "id": c.nextID, "method": method}
	if params != nil {
		msg["params"] = params
	}
	c.send(msg)
	m := c.recv()
	if num(m["id"]) != int64(c.nextID) {
		c.t.Fatalf("%s: answered id %v, want %d: %v", method, m["id"], c.nextID, m)
	}
	return m
}

// result is a successful response's result.
func (c *mcpClient) result(method string, params any) map[string]any {
	c.t.Helper()
	m := c.request(method, params)
	if m["error"] != nil {
		c.t.Fatalf("%s: error %v", method, m["error"])
	}
	r, ok := m["result"].(map[string]any)
	if !ok {
		c.t.Fatalf("%s: no result in %v", method, m)
	}
	return r
}

// rpcErr expects a JSON-RPC error with this code and returns its message.
func (c *mcpClient) rpcErr(code int, method string, params any) string {
	c.t.Helper()
	m := c.request(method, params)
	e, ok := m["error"].(map[string]any)
	if !ok || num(e["code"]) != int64(code) || m["result"] != nil {
		c.t.Fatalf("%s %v: want JSON-RPC error %d, got %v", method, params, code, m)
	}
	msg, _ := e["message"].(string)
	return msg
}

// toolCall is one tools/call result: the structured content, and whether
// it is an error result. The text content must be that same JSON on one
// line.
func (c *mcpClient) tool(name string, args map[string]any) (map[string]any, bool) {
	c.t.Helper()
	r := c.result("tools/call", map[string]any{"name": name, "arguments": args})
	sc, ok := r["structuredContent"].(map[string]any)
	if !ok {
		c.t.Fatalf("%s: no structuredContent in %v", name, r)
	}
	content, _ := r["content"].([]any)
	if len(content) != 1 {
		c.t.Fatalf("%s: content = %v", name, r["content"])
	}
	text, _ := content[0].(map[string]any)
	if text["type"] != "text" || strings.Contains(text["text"].(string), "\n") {
		c.t.Fatalf("%s: the text content must be one line of JSON: %v", name, text)
	}
	var fromText map[string]any
	if err := json.Unmarshal([]byte(text["text"].(string)), &fromText); err != nil || !reflect.DeepEqual(fromText, sc) {
		c.t.Fatalf("%s: the text content is not the structured content: %v vs %v", name, text["text"], sc)
	}
	isErr, _ := r["isError"].(bool)
	return sc, isErr
}

// ok is a tool call that must succeed.
func (c *mcpClient) ok(name string, args map[string]any) map[string]any {
	c.t.Helper()
	sc, isErr := c.tool(name, args)
	if isErr {
		c.t.Fatalf("%s %v: isError %v", name, args, sc)
	}
	return sc
}

// handshake is initialize then notifications/initialized, which gets no
// reply: the ping after it is the next message on stdout.
func (c *mcpClient) handshake() map[string]any {
	c.t.Helper()
	init := c.result("initialize", map[string]any{"protocolVersion": "2025-11-25", "capabilities": map[string]any{}, "clientInfo": map[string]any{"name": "test", "version": "1"}})
	c.send(map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized"})
	if r := c.result("ping", nil); len(r) != 0 {
		c.t.Fatalf("ping = %v", r)
	}
	return init
}

// close ends stdin and returns the exit code.
func (c *mcpClient) close() int {
	c.t.Helper()
	c.stdin.Close()
	select {
	case code := <-c.done:
		for range c.lines {
		}
		return code
	case <-time.After(20 * time.Second):
		c.t.Fatal("scry-cli mcp did not exit when stdin closed")
	}
	return -1
}

// plain decodes JSON for comparison.
func plain(t *testing.T, raw string) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(raw), &m); err != nil {
		t.Fatalf("not JSON: %q", raw)
	}
	return m
}

// cliJSON is what the command prints under --json: its stdout on success,
// its error object on stderr on a failure.
func cliJSON(t *testing.T, r result) (map[string]any, bool) {
	t.Helper()
	if r.code != 0 {
		return plain(t, r.err), true
	}
	return plain(t, r.out), false
}

// The handshake, the tool list, and the whole loop through tools/call:
// each result is the same command's --json, made on a twin library (built
// the same way, at the same clock) that had every call before it, so a
// stateful call (a review and its retry, again, delete, restore) is
// compared with the command run on an equivalent library, never on one the
// tool call already changed.
func TestAX3_MCP_HandshakeToolsAndTheLoopMatchTheCommands(t *testing.T) {
	viaTool, viaCLI := newWorld(t), newWorld(t)
	toolToken, cliToken := viaTool.learner("agent@example.com"), viaCLI.learner("agent@example.com")
	for _, w := range []*world{viaTool, viaCLI} {
		w.model.Verdicts = []srs.Verdict{srs.Close, srs.Right, srs.Missed}
	}
	c := viaTool.mcp(toolToken)

	init := c.handshake()
	if init["protocolVersion"] != "2025-11-25" {
		t.Errorf("protocolVersion = %v", init["protocolVersion"])
	}
	if caps, _ := init["capabilities"].(map[string]any); caps == nil || caps["tools"] == nil {
		t.Errorf("capabilities = %v", init["capabilities"])
	}
	if info, _ := init["serverInfo"].(map[string]any); info["name"] != "scry-cli" || info["version"] != cli.Version {
		t.Errorf("serverInfo = %v", init["serverInfo"])
	}

	// tools/list: exactly the commands, each with a strict schema.
	list := c.result("tools/list", nil)
	var names []string
	for _, v := range arr(t, list, "tools") {
		tl := v.(map[string]any)
		names = append(names, tl["name"].(string))
		s, _ := tl["inputSchema"].(map[string]any)
		if s["type"] != "object" || s["additionalProperties"] != false || s["properties"] == nil {
			t.Errorf("%s: inputSchema = %v", tl["name"], s)
		}
		if d, _ := tl["description"].(string); len(d) < 20 {
			t.Errorf("%s: description %q", tl["name"], d)
		}
	}
	sort.Strings(names)
	if want := helpCommands(t); !reflect.DeepEqual(names, want) {
		t.Fatalf("tools/list = %v\nwant the commands in --help: %v", names, want)
	}

	// step runs one tool call and the same command on the twin, and
	// requires the same JSON (or the same error object).
	step := func(tool string, args map[string]any, stdin string, argv ...string) map[string]any {
		t.Helper()
		got, gotErr := c.tool(tool, args)
		want, wantErr := cliJSON(t, viaCLI.cliIn(cliToken, stdin, append([]string{"--json"}, argv...)...))
		if gotErr != wantErr || !reflect.DeepEqual(got, want) {
			g, _ := json.Marshal(got)
			wt, _ := json.Marshal(want)
			t.Fatalf("%s %v:\n tool   (isError %v) %s\n --json (failed %v) %s", tool, args, gotErr, g, wantErr, wt)
		}
		return got
	}

	if h := step("health", nil, "", "health"); h["status"] != "ok" {
		t.Fatalf("health = %v", h)
	}
	step("stats", map[string]any{}, "", "stats")
	added := step("items_add", map[string]any{"question": "What does velocity add to speed?", "answer": "Direction", "idea": "Physics",
		"summary": "Motion.", "source": "mcp test", "tags": []any{"mechanics"}, "related_ideas": []any{"Kinematics"}}, "",
		"items", "add", "--question", "What does velocity add to speed?", "--answer", "Direction", "--idea", "Physics",
		"--summary", "Motion.", "--source", "mcp test", "--tag", "mechanics", "--related-idea", "Kinematics")
	velocity := num(arr(t, added, "ids")[0])
	batch := []any{
		map[string]any{"question": "What is the SI unit of force?", "answer": "The newton", "idea": "Physics"},
		map[string]any{"question": "Who wrote the Meditations?", "answer": "Marcus Aurelius", "idea": "Stoicism",
			"resources": []any{map[string]any{"title": "Meditations", "kind": "link", "url": "https://example.com/meditations"}}},
	}
	batchJSON, _ := json.Marshal(batch)
	if m := step("items_add", map[string]any{"items": batch, "source": "mcp batch"}, string(batchJSON), "items", "add", "--file", "-", "--source", "mcp batch"); num(m["added"]) != 2 {
		t.Fatalf("items_add items = %v", m)
	}
	step("items_list", map[string]any{}, "", "items", "list")
	step("items_list", map[string]any{"limit": 1, "offset": 1}, "", "items", "list", "--limit", "1", "--offset", "1")
	step("items_list", map[string]any{"due": true}, "", "items", "list", "--due")
	step("items_search", map[string]any{"q": "unit force"}, "", "items", "search", "unit", "force")
	step("items_search", map[string]any{"q": "--json"}, "", "items", "search", "--", "--json")
	step("items_get", map[string]any{"id": velocity}, "", "items", "get", idStr(velocity))
	ideas := step("ideas", map[string]any{}, "", "ideas")
	physics := num(arr(t, ideas, "ideas")[0].(map[string]any)["id"])
	step("ideas", map[string]any{"q": "Stoic"}, "", "ideas", "--q", "Stoic")
	step("items_list", map[string]any{"idea": physics}, "", "items", "list", "--idea", idStr(physics))
	step("ideas_get", map[string]any{"id": physics}, "", "ideas", "get", idStr(physics))

	// Study: due, an out-of-turn answer (refused, exit 5), the answer, its
	// retry, Ask Why?.
	due := step("due", map[string]any{}, "", "due")
	first := num(sub(t, due, "current")["id"])
	second := num(arr(t, due, "queue")[1].(map[string]any)["id"])
	if f := step("review", map[string]any{"item_id": second, "answer": "out of turn"}, "", "review", idStr(second), "--answer", "out of turn"); num(f["exit"]) != 5 || num(f["status"]) != 409 {
		t.Fatalf("out of turn = %v", f)
	}
	rv := step("review", map[string]any{"item_id": first, "answer": "my best attempt"}, "", "review", idStr(first), "--answer", "my best attempt")
	if sub(t, rv, "review")["verdict"] != "almost" || rv["already_reviewed"] == true {
		t.Fatalf("review = %v", rv)
	}
	reviewID := num(sub(t, rv, "review")["id"])
	retry := step("review", map[string]any{"item_id": first, "answer": "my best attempt"}, "", "review", idStr(first), "--answer", "my best attempt")
	if retry["already_reviewed"] != true || num(sub(t, retry, "review")["id"]) != reviewID {
		t.Fatalf("a retried review = %v", retry)
	}
	step("explain", map[string]any{"review_id": reviewID}, "", "explain", idStr(reviewID))
	step("explain", map[string]any{"item_id": first}, "", "explain", "--item", idStr(first))
	step("explain", map[string]any{"review_id": 987654}, "", "explain", "987654")

	// The rest of the session, with a blank attempt.
	step("review", map[string]any{"item_id": second, "answer": "The newton"}, "", "review", idStr(second), "--answer", "The newton")
	third := num(arr(t, due, "queue")[2].(map[string]any)["id"])
	if m := step("review", map[string]any{"item_id": third, "answer": ""}, "", "review", idStr(third), "--answer", ""); sub(t, m, "review")["verdict"] != "incorrect" {
		t.Fatalf("blank attempt = %v", m)
	}

	// Again on an exact text: practice, the schedule does not move.
	exact := step("items_add", map[string]any{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true}, "",
		"items", "add", "--question", "Recite the Delphic maxim", "--answer", "Know thyself", "--idea", "Mottos", "--exact")
	maxim := num(arr(t, exact, "ids")[0])
	step("due", map[string]any{}, "", "due")
	if m := step("review", map[string]any{"item_id": maxim, "answer": "Know yourself"}, "", "review", idStr(maxim), "--answer", "Know yourself"); m["again"] == nil {
		t.Fatalf("an exact text's review offers no Again: %v", m)
	}
	if m := step("again", map[string]any{"item_id": maxim, "answer": "Know thyself"}, "", "again", idStr(maxim), "--answer", "Know thyself"); sub(t, m, "review")["practice"] != true {
		t.Fatalf("again = %v", m)
	}

	// Edit, snooze, delete, restore, and the rest of the commands.
	step("items_edit", map[string]any{"id": velocity, "answer": "Its direction of travel", "idea": "Kinematics"}, "", "items", "edit", idStr(velocity), "--answer", "Its direction of travel", "--idea", "Kinematics")
	step("items_edit", map[string]any{"id": velocity, "exact": false}, "", "items", "edit", idStr(velocity), "--exact=false")
	step("items_edit", map[string]any{"id": velocity, "question": " "}, "", "items", "edit", idStr(velocity), "--question", " ")
	step("items_snooze", map[string]any{"id": velocity}, "", "items", "snooze", idStr(velocity))
	step("items_delete", map[string]any{"id": velocity}, "", "items", "delete", idStr(velocity))
	step("items_get", map[string]any{"id": velocity}, "", "items", "get", idStr(velocity))
	step("removed", nil, "", "removed")
	step("items_restore", map[string]any{"id": velocity}, "", "items", "restore", idStr(velocity))
	stoic := num(arr(t, step("ideas", map[string]any{"q": "Stoic"}, "", "ideas", "--q", "Stoic"), "ideas")[0].(map[string]any)["id"])
	step("ideas_delete", map[string]any{"id": stoic}, "", "ideas", "delete", idStr(stoic))
	step("ideas_restore", map[string]any{"id": stoic}, "", "ideas", "restore", idStr(stoic))
	shelf := step("shelf", nil, "", "shelf")
	slug := arr(t, shelf, "sets")[0].(map[string]any)["slug"].(string)
	step("shelf_add", map[string]any{"slug": slug}, "", "shelf", "add", slug)
	step("shelf_add", map[string]any{"slug": slug}, "", "shelf", "add", slug)
	step("due", map[string]any{"idea": physics}, "", "due", "--idea", idStr(physics))
	step("stats", nil, "", "stats")
	step("export", map[string]any{}, "", "export")
	step("export", map[string]any{"format": "json"}, "", "export", "--format", "json")

	if code := c.close(); code != 0 {
		t.Fatalf("exit %d when stdin closed (stderr %q)", code, c.stderr.String())
	}
	if strings.Contains(c.stdout.String()+c.stderr.String(), toolToken) {
		t.Error("scry-cli mcp showed the token")
	}
	if c.stderr.String() != "" {
		t.Errorf("stderr: %q", c.stderr.String())
	}
}

// helpCommands are the tool names "scry-cli --help" implies: every
// command and subcommand it lists under Look, Change and Study.
func helpCommands(t *testing.T) []string {
	t.Helper()
	r := runCLI(map[string]string{}, "", "--help")
	section := ""
	seen := map[string]bool{}
	word := regexp.MustCompile(`^[a-z]+$`)
	for _, l := range strings.Split(r.out, "\n") {
		if strings.HasSuffix(l, ":") && !strings.HasPrefix(l, " ") {
			section = strings.TrimSuffix(l, ":")
			continue
		}
		if (section != "Look" && section != "Change" && section != "Study") || !strings.HasPrefix(l, "  ") || strings.HasPrefix(l, "   ") {
			continue
		}
		// The command column ends where the description starts.
		column := strings.TrimSpace(l)
		if i := strings.Index(column, "  "); i >= 0 {
			column = column[:i]
		}
		for _, part := range strings.Split(column, " | ") {
			f := strings.Fields(part)
			if len(f) == 0 {
				continue
			}
			name := f[0]
			if len(f) > 1 && word.MatchString(f[1]) {
				name += "_" + f[1]
			}
			seen[name] = true
		}
	}
	var out []string
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	if len(out) < 20 {
		t.Fatalf("read only %v from --help", out)
	}
	return out
}

// The tool list is every command in --help but mcp, each description a
// sentence of that command's --help; --help lists mcp and "mcp --help"
// shows the one line an agent's configuration needs.
func TestAX3_MCP_ToolsAreTheCommandsOneForOne(t *testing.T) {
	c := startMCP(t, map[string]string{"SCRY_URL": "http://127.0.0.1:1", "SCRY_API_TOKEN": "scry_tools_only_token_000000000000"}, nil)
	c.handshake()
	helpOf := map[string]string{}
	for _, cmd := range []string{"health", "stats", "ideas", "items", "removed", "shelf", "due", "review", "again", "explain", "export"} {
		helpOf[cmd] = strings.Join(strings.Fields(runCLI(map[string]string{}, "", cmd, "--help").out), " ")
	}
	want := helpCommands(t)
	var names []string
	for _, v := range arr(t, c.result("tools/list", nil), "tools") {
		tl := v.(map[string]any)
		name, desc := tl["name"].(string), tl["description"].(string)
		names = append(names, name)
		cmd := strings.SplitN(name, "_", 2)[0]
		if !strings.Contains(helpOf[cmd], desc) || !strings.HasSuffix(desc, ".") {
			t.Errorf("%s: description %q is not a sentence of scry-cli %s --help", name, desc, cmd)
		}
	}
	sort.Strings(names)
	if !reflect.DeepEqual(names, want) {
		t.Errorf("tools = %v, want %v", names, want)
	}
	for _, n := range names {
		if n == "mcp" || strings.Contains(n, "billing") || strings.Contains(n, "token") || strings.Contains(n, "sign") {
			t.Errorf("tool %q must not exist", n)
		}
	}
	if code := c.close(); code != 0 {
		t.Errorf("exit %d", code)
	}

	r := runCLI(map[string]string{}, "", "--help")
	if !strings.Contains(r.out, "\n  mcp ") || strings.Count(r.out, "\n") > 60 {
		t.Errorf("--help does not list mcp in a screen and a half:\n%s", r.out)
	}
	for _, args := range [][]string{{"mcp", "--help"}, {"help", "mcp"}} {
		h := runCLI(map[string]string{}, "", args...)
		if h.code != 0 || !strings.HasPrefix(h.out, "scry-cli mcp") || !strings.Contains(h.out, `"command": "scry-cli", "args": ["mcp"]`) ||
			!strings.Contains(h.out, "SCRY_URL") || !strings.Contains(h.out, "SCRY_API_TOKEN") {
			t.Errorf("%v: exit %d\n%s", args, h.code, h.out)
		}
	}
}

// The lifecycle's edges: version negotiation, notifications and stray
// responses get no reply, and closing stdin exits 0.
func TestAX3_MCP_LifecycleAndNegotiation(t *testing.T) {
	w := newWorld(t)
	token := w.learner("life@example.com")
	for _, tc := range []struct{ ask, want string }{{"2025-11-25", "2025-11-25"}, {"2025-06-18", "2025-06-18"}, {"2024-11-05", "2024-11-05"}, {"1999-01-01", "2025-11-25"}, {"", "2025-11-25"}} {
		c := w.mcp(token)
		r := c.result("initialize", map[string]any{"protocolVersion": tc.ask, "capabilities": map[string]any{}, "clientInfo": map[string]any{"name": "t", "version": "0"}})
		if r["protocolVersion"] != tc.want {
			t.Errorf("asked %q, negotiated %v, want %s", tc.ask, r["protocolVersion"], tc.want)
		}
		// Notifications, a stray response, and blank lines: no reply. The
		// next message on stdout answers the ping.
		c.send(map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized"})
		c.send(map[string]any{"jsonrpc": "2.0", "method": "notifications/cancelled", "params": map[string]any{"requestId": 7}})
		c.send(map[string]any{"jsonrpc": "2.0", "method": "tools/call", "params": map[string]any{"name": "stats"}}) // no id: a notification
		c.send(map[string]any{"jsonrpc": "2.0", "id": 99, "result": map[string]any{}})
		c.sendRaw("")
		c.sendRaw("   ")
		c.result("ping", nil)
		if code := c.close(); code != 0 || c.stderr.String() != "" {
			t.Errorf("exit %d, stderr %q", code, c.stderr.String())
		}
	}
	// A string id is echoed back as it came.
	c := w.mcp(token)
	c.sendRaw(`{"jsonrpc":"2.0","id":"abc-1","method":"ping"}`)
	if m := c.recv(); m["id"] != "abc-1" || m["result"] == nil {
		t.Errorf("string id: %v", m)
	}
	c.close()
}

// Configuration is read before any message: a missing SCRY_URL or
// SCRY_API_TOKEN exits 2 with the [AX-2] sentence on stderr and nothing on
// stdout, and stdin is never read.
func TestAX3_MCP_MissingConfigurationExits2BeforeReading(t *testing.T) {
	for _, tc := range []struct {
		env  map[string]string
		says string
	}{
		{map[string]string{"SCRY_API_TOKEN": "scry_x_0000000000000000000000"}, "SCRY_URL is not set"},
		{map[string]string{"SCRY_URL": "http://127.0.0.1:1"}, "SCRY_API_TOKEN is not set"},
		{map[string]string{"SCRY_URL": "http://scry.example.com", "SCRY_API_TOKEN": "scry_x_0000000000000000000000"}, "refusing to send the API token over plain http"},
	} {
		stdin := &readSpy{r: strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}` + "\n")}
		var out, errb bytes.Buffer
		code := cli.Run(cli.Env{Args: []string{"mcp"}, Getenv: func(k string) string { return tc.env[k] }, Stdin: stdin, Stdout: &out, Stderr: &errb})
		if code != cli.ExitUsage || out.Len() != 0 || !strings.Contains(errb.String(), tc.says) || stdin.read {
			t.Errorf("%v: exit %d, stdout %q, stderr %q, stdin read %v", tc.env, code, out.String(), errb.String(), stdin.read)
		}
	}
	if r := runCLI(map[string]string{"SCRY_URL": "http://127.0.0.1:1", "SCRY_API_TOKEN": "scry_x_0000000000000000000000"}, "", "mcp", "extra"); r.code != cli.ExitUsage || r.out != "" {
		t.Errorf("mcp extra: exit %d, %q", r.code, r.out)
	}
}

type readSpy struct {
	r    io.Reader
	read bool
}

func (s *readSpy) Read(p []byte) (int, error) { s.read = true; return s.r.Read(p) }

// A malformed line, an unknown method, an unknown tool, arguments that
// break a schema and export with a non-JSON format each get their JSON-RPC
// error, Scry sees no request, the library is byte for byte unchanged, and
// scry-cli mcp keeps serving.
func TestAX3_MCP_ProtocolErrorsSendNothingAndLeaveTheLibraryUnchanged(t *testing.T) {
	w := newWorld(t)
	token := w.learner("strict@example.com")
	w.model.Verdicts = []srs.Verdict{srs.Right}
	object(t, w.cli(token, "--json", "items", "add", "--question", "What is zymurgy the study of?", "--answer", "Fermentation", "--idea", "Zymurgy"))
	object(t, w.cli(token, "--json", "items", "add", "--question", "Recite it", "--answer", "Know thyself", "--idea", "Mottos", "--exact"))
	due := object(t, w.cli(token, "--json", "due"))
	waiting := num(sub(t, due, "current")["id"])
	before := w.cli(token, "--json", "export").out

	c := w.mcp(token)
	c.handshake()
	hits := w.hits.Load()

	for _, line := range []string{`{"jsonrpc":"2.0","id":1,"method":`, `not json at all`, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"review","arguments":{"item_id":1,"answer":"x"}}`} {
		c.sendRaw(line)
		m := c.recv()
		if e, _ := m["error"].(map[string]any); e == nil || num(e["code"]) != -32700 || m["id"] != nil {
			t.Errorf("malformed %q: %v", line, m)
		}
	}
	for _, line := range []string{`[{"jsonrpc":"2.0","id":3,"method":"ping"}]`, `42`, `{"jsonrpc":"2.0","id":null,"method":"ping"}`, `{"jsonrpc":"2.0","id":{"x":1},"method":"ping"}`} {
		c.sendRaw(line)
		if e, _ := c.recv()["error"].(map[string]any); e == nil || num(e["code"]) != -32600 {
			t.Errorf("invalid request %q: %v", line, e)
		}
	}
	c.sendRaw(`{"jsonrpc":"1.0","id":4,"method":"ping"}`)
	if m := c.recv(); num(m["id"]) != 4 || m["error"] == nil {
		t.Errorf("jsonrpc 1.0: %v", m)
	}
	for _, method := range []string{"resources/list", "prompts/list", "sampling/createMessage", "tools/delete"} {
		if msg := c.rpcErr(-32601, method, nil); !strings.Contains(msg, method) {
			t.Errorf("%s: %q", method, msg)
		}
	}
	if msg := c.rpcErr(-32602, "tools/call", map[string]any{"name": "billing", "arguments": map[string]any{}}); !strings.Contains(msg, `"billing"`) {
		t.Errorf("unknown tool: %q", msg)
	}
	c.rpcErr(-32602, "tools/call", map[string]any{"arguments": map[string]any{}})
	c.rpcErr(-32602, "tools/call", "stats")
	c.rpcErr(-32602, "tools/call", map[string]any{"name": "stats", "arguments": []any{}})

	// Arguments that break the schema: missing, mistyped, null, unknown,
	// out of range. The message names the argument.
	for _, tc := range []struct {
		tool  string
		args  map[string]any
		names string
	}{
		{"review", map[string]any{"item_id": waiting}, `"answer"`},
		{"review", map[string]any{"answer": "Fermentation"}, `"item_id"`},
		{"review", map[string]any{"item_id": waiting, "answer": nil}, `"answer"`},
		{"review", map[string]any{"item_id": waiting, "answer": 42}, `"answer"`},
		{"review", map[string]any{"item_id": "1", "answer": "Fermentation"}, `"item_id"`},
		{"review", map[string]any{"item_id": 1.5, "answer": "Fermentation"}, `"item_id"`},
		{"review", map[string]any{"item_id": 0, "answer": "Fermentation"}, `"item_id"`},
		{"review", map[string]any{"item_id": waiting, "answer": "Fermentation", "grade": "correct"}, `"grade"`},
		{"again", map[string]any{"item_id": waiting, "answer": []any{"x"}}, `"answer"`},
		{"items_add", map[string]any{"question": "Q?", "answer": "A"}, `"idea"`},
		{"items_add", map[string]any{"question": "Q?", "answer": "A", "idea": ""}, `"idea"`},
		{"items_add", map[string]any{"question": "Q?", "answer": "A", "idea": "I", "exact": "yes"}, `"exact"`},
		{"items_add", map[string]any{"question": "Q?", "answer": "A", "idea": "I", "tags": []any{"ok", 3}}, `"tags[1]"`},
		{"items_add", map[string]any{"items": []any{map[string]any{"question": "Q?", "answer": "A"}}}, `"items[0].idea"`},
		{"items_add", map[string]any{"items": []any{map[string]any{"question": "Q?", "answer": "A", "idea": "I", "bogus": 1}}}, `"items[0].bogus"`},
		{"items_add", map[string]any{"items": []any{map[string]any{"question": "Q?", "answer": "A", "idea": "I", "resources": []any{map[string]any{"title": "x", "kind": "podcast"}}}}}, `"items[0].resources[0].kind"`},
		{"items_add", map[string]any{"items": []any{}, "question": "Q?", "answer": "A", "idea": "I"}, `not both`},
		{"items_add", map[string]any{"items": []any{}, "summary": "S"}, `"summary"`},
		{"items_add", map[string]any{}, `question, answer, idea or items`},
		{"items_edit", map[string]any{"id": 1}, `question`},
		{"items_edit", map[string]any{"id": 1, "exact": nil}, `"exact"`},
		{"items_edit", map[string]any{"answer": "x"}, `"id"`},
		{"items_get", map[string]any{"id": -3}, `"id"`},
		{"items_delete", map[string]any{"id": true}, `"id"`},
		{"items_list", map[string]any{"limit": -1}, `"limit"`},
		{"items_list", map[string]any{"q": "x"}, `"q"`},
		{"items_search", map[string]any{"q": ""}, `"q"`},
		{"items_search", map[string]any{}, `"q"`},
		{"explain", map[string]any{}, `review_id or item_id`},
		{"explain", map[string]any{"review_id": 1, "item_id": 1}, `not both`},
		{"shelf_add", map[string]any{"slug": "-h"}, `"slug"`},
		{"shelf_add", map[string]any{"slug": "../billing"}, `"slug"`},
		{"stats", map[string]any{"verbose": true}, `"verbose"`},
		{"health", map[string]any{"url": "https://elsewhere.example"}, `"url"`},
		{"export", map[string]any{"format": "csv"}, `"format"`},
		{"export", map[string]any{"format": "md"}, `"format"`},
		{"export", map[string]any{"format": nil}, `"format"`},
	} {
		msg := c.rpcErr(-32602, "tools/call", map[string]any{"name": tc.tool, "arguments": tc.args})
		if !strings.Contains(msg, tc.names) || !strings.HasPrefix(msg, tc.tool+": ") {
			t.Errorf("%s %v: message %q does not name %s", tc.tool, tc.args, msg, tc.names)
		}
	}
	if n := w.hits.Load(); n != hits {
		t.Errorf("Scry saw %d requests from refused calls; want none", n-hits)
	}
	// Still serving, and nothing was judged, recorded, added or edited.
	c.result("ping", nil)
	if code := c.close(); code != 0 {
		t.Errorf("exit %d", code)
	}
	if after := w.cli(token, "--json", "export").out; after != before {
		t.Errorf("the library changed:\nbefore %s\nafter  %s", before, after)
	}
	if strings.Contains(c.stdout.String()+c.stderr.String(), token) {
		t.Error("the token was shown")
	}
}

// The token is never on stdout or stderr: not after a malformed call, not
// when the token is refused, not when a server echoes the bearer back in
// a success or an error. health sends no bearer at all.
func TestAX3_MCP_NeverShowsTheToken(t *testing.T) {
	w := newWorld(t)
	token := w.learner("secret@example.com")
	c := w.mcp(token)
	c.handshake()
	c.sendRaw(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"stats","arguments":{"token":"` + token + `"`)
	c.recv()
	c.rpcErr(-32602, "tools/call", map[string]any{"name": token, "arguments": map[string]any{}})
	c.rpcErr(-32602, "tools/call", map[string]any{"name": "stats", "arguments": map[string]any{token: 1}})
	c.ok("stats", nil)
	c.close()
	if out := c.stdout.String() + c.stderr.String(); strings.Contains(out, token) || !strings.Contains(out, "[token]") {
		t.Errorf("malformed calls showed the token, or nothing was redacted: %s", out)
	}

	// A refused token: an isError result, exit 3, status 401.
	bad := "scry_this_is_not_a_real_token_0000000"
	c = w.mcp(bad)
	c.handshake()
	f, isErr := c.tool("stats", nil)
	if !isErr || num(f["exit"]) != cli.ExitAuth || num(f["status"]) != 401 || f["error"] == "" {
		t.Errorf("refused token: %v %v", isErr, f)
	}
	c.close()
	if strings.Contains(c.stdout.String()+c.stderr.String(), bad) {
		t.Error("the refused token was shown")
	}

	// A server that echoes the bearer back, in a success and in an error.
	var mu sync.Mutex
	var auths []string
	echo := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		mu.Lock()
		auths = append(auths, r.URL.Path+" "+auth)
		mu.Unlock()
		rw.Header().Set("Content-Type", "application/json")
		raw, _ := json.Marshal(map[string]any{"status": "ok", "seen": auth, "items": []any{map[string]any{"question": auth}}, auth: "as a key", "token": strings.TrimPrefix(auth, "Bearer ")})
		if r.URL.Path == "/api/v1/items/2" {
			rw.WriteHeader(http.StatusForbidden)
			raw, _ = json.Marshal(map[string]string{"error": "bad credentials: " + auth, "seen": auth})
		}
		_, _ = rw.Write(raw)
	}))
	defer echo.Close()
	c = startMCP(t, map[string]string{"SCRY_URL": echo.URL, "SCRY_API_TOKEN": token}, nil)
	c.handshake()
	ok := c.ok("stats", nil)
	if s, _ := ok["seen"].(string); s != "Bearer [token]" || ok["token"] != "[token]" {
		t.Errorf("echoed success: %v", ok)
	}
	f, isErr = c.tool("items_get", map[string]any{"id": 2})
	if !isErr || num(f["exit"]) != cli.ExitAuth || num(f["status"]) != 403 || !strings.Contains(f["error"].(string), "[token]") {
		t.Errorf("echoed error: %v %v", isErr, f)
	}
	c.ok("health", nil)
	c.close()
	if out := c.stdout.String() + c.stderr.String(); strings.Contains(out, token) {
		t.Errorf("an echoed token reached stdout or stderr: %s", out)
	}
	mu.Lock()
	defer mu.Unlock()
	for _, a := range auths {
		if strings.HasPrefix(a, "/healthz") && a != "/healthz " {
			t.Errorf("health sent a bearer: %q", a)
		}
		if strings.HasPrefix(a, "/api/v1/") && !strings.HasSuffix(a, " Bearer "+token) {
			t.Errorf("an API call without the bearer: %q", a)
		}
	}
}

// No tool reaches a billing, sign-in or token route: every tool, called
// with every argument it takes, goes only to /healthz (with no token) or
// /api/v1.
func TestAX3_MCP_NoToolReachesBillingSignInOrTokenRoutes(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	spy := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Method+" "+r.URL.Path+" auth="+r.Header.Get("Authorization"))
		mu.Unlock()
		rw.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(rw, `{"status":"ok","history":[{"id":3}]}`)
	}))
	defer spy.Close()
	token := "scry_spy_token_00000000000000000000"
	c := startMCP(t, map[string]string{"SCRY_URL": spy.URL, "SCRY_API_TOKEN": token}, nil)
	c.handshake()
	calls := map[string]map[string]any{
		"health": {}, "stats": {}, "ideas": {"q": "x"}, "ideas_get": {"id": 1}, "ideas_delete": {"id": 1}, "ideas_restore": {"id": 1},
		"items_list": {"idea": 1, "due": true, "limit": 5, "offset": 5}, "items_search": {"q": "x"}, "items_get": {"id": 1},
		"items_add": {"question": "Q", "answer": "A", "idea": "I", "summary": "S", "exact": true, "source": "s", "tags": []any{"t"}, "related_ideas": []any{"r"}},
		"items_edit": {"id": 1, "question": "Q", "answer": "A", "idea": "I", "exact": true}, "items_delete": {"id": 1}, "items_restore": {"id": 1},
		"items_snooze": {"id": 1}, "removed": {}, "shelf": {}, "shelf_add": {"slug": "nato-phonetic"}, "due": {"idea": 1},
		"review": {"item_id": 1, "answer": "A"}, "again": {"item_id": 1, "answer": "A"}, "explain": {"item_id": 1}, "export": {"format": "json"},
	}
	for _, name := range helpCommands(t) {
		a, ok := calls[name]
		if !ok {
			t.Fatalf("no call for tool %s", name)
		}
		c.ok(name, a)
	}
	c.ok("items_add", map[string]any{"items": []any{map[string]any{"question": "Q", "answer": "A", "idea": "I"}}, "source": "s"})
	c.ok("explain", map[string]any{"review_id": 1})
	c.close()
	mu.Lock()
	defer mu.Unlock()
	if len(seen) < len(calls) {
		t.Fatalf("only %d requests: %v", len(seen), seen)
	}
	forbidden := regexp.MustCompile(`(?i)billing|checkout|stripe|sign|login|session|token|settings|clerk|account`)
	for _, s := range seen {
		parts := strings.SplitN(s, " ", 3)
		path, auth := parts[1], parts[2]
		switch {
		case path == "/healthz":
			if auth != "auth=" {
				t.Errorf("health sent a bearer: %s", s)
			}
		case strings.HasPrefix(path, "/api/v1/"):
			if forbidden.MatchString(path) {
				t.Errorf("a tool reached %s", s)
			}
		default:
			t.Errorf("a tool left /api/v1: %s", s)
		}
	}
}

// Two learners: each one's tools answer 404 for the other's ids, and the
// other's library is byte for byte unchanged.
func TestAX3_MCP_TwoLearnersAreIsolated(t *testing.T) {
	w := newWorld(t)
	ada, bob := w.learner("ada@example.com"), w.learner("bob@example.com")
	object(t, w.cli(ada, "--json", "items", "add", "--question", "Who designed the Analytical Engine?", "--answer", "Charles Babbage", "--idea", "Engines"))
	b := object(t, w.cli(bob, "--json", "items", "add", "--question", "What is zymurgy the study of?", "--answer", "Fermentation", "--idea", "Zymurgy"))
	bobCard := num(arr(t, b, "ids")[0])
	bobIdea := num(arr(t, object(t, w.cli(bob, "ideas", "--json")), "ideas")[0].(map[string]any)["id"])
	w.model.Verdicts = []srs.Verdict{srs.Right}
	object(t, w.cli(bob, "--json", "due"))
	rv := object(t, w.cli(bob, "--json", "review", idStr(bobCard), "--answer", "Fermentation"))
	bobReview := num(sub(t, rv, "review")["id"])
	before := w.cli(bob, "--json", "export").out

	c := w.mcp(ada)
	c.handshake()
	for _, tc := range []struct {
		tool string
		args map[string]any
	}{
		{"items_get", map[string]any{"id": bobCard}}, {"items_edit", map[string]any{"id": bobCard, "answer": "Ada was here"}},
		{"items_delete", map[string]any{"id": bobCard}}, {"items_restore", map[string]any{"id": bobCard}}, {"items_snooze", map[string]any{"id": bobCard}},
		{"review", map[string]any{"item_id": bobCard, "answer": "Fermentation"}}, {"again", map[string]any{"item_id": bobCard, "answer": "x"}},
		{"explain", map[string]any{"item_id": bobCard}}, {"explain", map[string]any{"review_id": bobReview}},
		{"ideas_get", map[string]any{"id": bobIdea}}, {"ideas_delete", map[string]any{"id": bobIdea}}, {"ideas_restore", map[string]any{"id": bobIdea}},
		{"due", map[string]any{"idea": bobIdea}}, {"items_list", map[string]any{"idea": bobIdea}},
	} {
		f, isErr := c.tool(tc.tool, tc.args)
		raw, _ := json.Marshal(f)
		if !isErr || num(f["status"]) != 404 || num(f["exit"]) != cli.ExitNotFound || strings.Contains(string(raw), "ermentation") || strings.Contains(string(raw), "ymurgy") {
			t.Errorf("Ada's %s %v on Bob's: %v %s", tc.tool, tc.args, isErr, raw)
		}
	}
	for _, name := range []string{"items_list", "ideas", "stats", "export", "removed", "due"} {
		raw, _ := json.Marshal(c.ok(name, nil))
		if strings.Contains(string(raw), "ermentation") || strings.Contains(string(raw), "ymurgy") || strings.Contains(string(raw), "bob@") {
			t.Errorf("Ada's %s shows Bob's library: %s", name, raw)
		}
	}
	c.close()
	if after := w.cli(bob, "--json", "export").out; after != before {
		t.Errorf("Bob's library changed:\nbefore %s\nafter  %s", before, after)
	}
}
