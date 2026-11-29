package cli

// scry-cli mcp ([AX-3]): Scry as an agent's own tools. An MCP server over
// stdio that is the CLI itself: every tool is one scry-cli command, run
// in-process under --json through the same HTTP client, token rules and
// redaction, so a tool sends exactly the request that command sends and
// returns the JSON that command prints, the token redacted from it.
//
// The protocol is JSON-RPC 2.0, one message per line on stdin and stdout,
// as MCP's stdio transport frames it (revision 2025-11-25). Stdout carries
// protocol messages and nothing else.

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// mcpProtocol is the MCP revision scry-cli mcp speaks, and answers with
// when a client asks for one it does not support.
const mcpProtocol = "2025-11-25"

// mcpProtocols are the revisions it supports: a client asking for one of
// these gets it back. The tools surface is the same in each.
var mcpProtocols = map[string]bool{"2025-11-25": true, "2025-06-18": true, "2025-03-26": true, "2024-11-05": true}

// JSON-RPC error codes.
const (
	rpcParse          = -32700
	rpcInvalidRequest = -32600
	rpcNoMethod       = -32601
	rpcInvalidParams  = -32602
)

// schema is the part of JSON Schema the tools use, and the validator below
// holds arguments to all of it.
type schema struct {
	Type                 string             `json:"type"`
	Description          string             `json:"description,omitempty"`
	Properties           map[string]*schema `json:"properties,omitempty"`
	Required             []string           `json:"required,omitempty"`
	AdditionalProperties *bool              `json:"additionalProperties,omitempty"`
	Items                *schema            `json:"items,omitempty"`
	Enum                 []string           `json:"enum,omitempty"`
	Default              any                `json:"default,omitempty"`
	Minimum              *int64             `json:"minimum,omitempty"`
	MinLength            *int               `json:"minLength,omitempty"`
	Pattern              string             `json:"pattern,omitempty"`
	// OneOf and AnyOf hold only "required" lists: which arguments go
	// together (exactly one set, or at least one).
	OneOf []*schema `json:"oneOf,omitempty"`
	AnyOf []*schema `json:"anyOf,omitempty"`
}

func (s *schema) MarshalJSON() ([]byte, error) {
	type plain schema
	if s.Type == "object" && s.Properties == nil {
		// An object always says what it holds, even when that is nothing.
		return json.Marshal(struct {
			*plain
			Properties map[string]*schema `json:"properties"`
		}{(*plain)(s), map[string]*schema{}})
	}
	return json.Marshal((*plain)(s))
}

var no = false

func ptr[T any](v T) *T { return &v }

func obj(props map[string]*schema, required ...string) *schema {
	return &schema{Type: "object", Properties: props, Required: required, AdditionalProperties: &no}
}

func strArg(desc string) *schema { return &schema{Type: "string", Description: desc} }
func textArg(desc string) *schema {
	return &schema{Type: "string", Description: desc, MinLength: ptr(1)}
}
func boolArg(desc string) *schema { return &schema{Type: "boolean", Description: desc} }
func idArg(desc string) *schema {
	return &schema{Type: "integer", Description: desc, Minimum: ptr(int64(1))}
}
func countArg(desc string) *schema {
	return &schema{Type: "integer", Description: desc, Minimum: ptr(int64(0))}
}
func listArg(desc string, of *schema) *schema {
	return &schema{Type: "array", Description: desc, Items: of}
}
func needs(sets ...[]string) []*schema {
	out := make([]*schema, len(sets))
	for i, s := range sets {
		out[i] = &schema{Required: s}
	}
	return out
}

// resourceSchema and cardSchema are a card in the POST /api/v1/items body.
var resourceSchema = obj(map[string]*schema{
	"title": strArg("its title"),
	"kind":  {Type: "string", Enum: []string{"explainer", "article", "video", "diagram", "link"}},
	"url":   strArg("a link, when it has one"),
	"body":  strArg("a short text, when it has one"),
})

var cardSchema = obj(map[string]*schema{
	"question":      strArg("the question"),
	"answer":        strArg("the correct answer"),
	"idea":          strArg("the idea it belongs to (existing or new)"),
	"summary":       strArg("a line about the idea, used if it is new"),
	"exact":         boolArg("judge word for word"),
	"resources":     listArg("learning resources for the card", resourceSchema),
	"ideaResources": listArg("learning resources for its idea", resourceSchema),
	"relatedTags":   listArg("related tags", &schema{Type: "string"}),
	"relatedIdeas":  listArg("titles of ideas to link its idea to", &schema{Type: "string"}),
}, "question", "answer", "idea")

// tool is one scry-cli command as an MCP tool.
type tool struct {
	name  string
	cmd   string // the command whose --help holds its description
	desc  string // a sentence from that --help
	input *schema
	// argv is the command line for valid arguments, and what the command
	// reads on stdin.
	argv func(a args) ([]string, []byte)
}

// args are a tool call's arguments, already held to the tool's schema.
type args map[string]any

func (a args) has(k string) bool { _, ok := a[k]; return ok }
func (a args) str(k string) string {
	s, _ := a[k].(string)
	return s
}

// num is an integer argument as the command line spells it.
func (a args) num(k string) string {
	n, _ := integer(a[k])
	return strconv.FormatInt(n, 10)
}

// flagIf adds --name=VALUE when the argument was given. The value rides in
// the same word as the flag, so whatever it holds ("--json", "-h", a
// leading dash) is only ever that flag's value.
func (a args) flagIf(argv []string, k, flagName string) []string {
	if !a.has(k) {
		return argv
	}
	switch v := a[k].(type) {
	case string:
		return append(argv, "--"+flagName+"="+v)
	case bool:
		return append(argv, "--"+flagName+"="+strconv.FormatBool(v))
	default:
		return append(argv, "--"+flagName+"="+a.num(k))
	}
}

func fixed(argv ...string) func(args) ([]string, []byte) {
	return func(args) ([]string, []byte) { return argv, nil }
}

func onID(argv ...string) func(args) ([]string, []byte) {
	return func(a args) ([]string, []byte) { return append(append([]string{}, argv...), a.num("id")), nil }
}

// sentence is the sentence of a command's --help that starts with lead,
// read across the help's line breaks.
func sentence(cmd, lead string) string {
	flat := strings.Join(strings.Fields(commandHelp[cmd]), " ")
	i := strings.Index(flat, lead)
	if i < 0 {
		panic("scry-cli: no help sentence for " + cmd + ": " + lead)
	}
	rest := flat[i:]
	if j := strings.Index(rest, ". "); j >= 0 {
		return rest[:j+1]
	}
	return rest
}

// tools are every command and subcommand in "scry-cli --help" but mcp,
// one for one. A command added there is a tool added here, in the same
// change (TestAX3_MCP_ToolsAreTheCommandsOneForOne holds them together).
var tools = []tool{
	{name: "health", cmd: "health", desc: sentence("health", "Ask whether"), input: obj(nil), argv: fixed("health")},
	{name: "stats", cmd: "stats", desc: sentence("stats", "Show the learner"), input: obj(nil), argv: fixed("stats")},
	{name: "ideas", cmd: "ideas", desc: sentence("ideas", "List the outline"),
		input: obj(map[string]*schema{"q": strArg("words the title or summary must hold")}),
		argv:  func(a args) ([]string, []byte) { return a.flagIf([]string{"ideas"}, "q", "q"), nil }},
	{name: "ideas_get", cmd: "ideas", desc: sentence("ideas", "Show one idea"), input: obj(map[string]*schema{"id": idArg("the idea's id")}, "id"), argv: onID("ideas", "get")},
	{name: "ideas_delete", cmd: "ideas", desc: sentence("ideas", "Remove an idea"), input: obj(map[string]*schema{"id": idArg("the idea's id")}, "id"), argv: onID("ideas", "delete")},
	{name: "ideas_restore", cmd: "ideas", desc: sentence("ideas", "Bring back an idea"), input: obj(map[string]*schema{"id": idArg("the idea's id")}, "id"), argv: onID("ideas", "restore")},
	{name: "items_list", cmd: "items", desc: sentence("items", "List cards"),
		input: obj(map[string]*schema{
			"idea":   idArg("only this idea's cards"),
			"due":    boolArg("only what is due today"),
			"limit":  countArg("page size (50 when 0 or left out; at most 200)"),
			"offset": countArg("skip this many"),
		}),
		argv: func(a args) ([]string, []byte) {
			argv := a.flagIf([]string{"items", "list"}, "idea", "idea")
			argv = a.flagIf(argv, "due", "due")
			argv = a.flagIf(argv, "limit", "limit")
			return a.flagIf(argv, "offset", "offset"), nil
		}},
	{name: "items_search", cmd: "items", desc: sentence("items", "Find the cards"),
		input: obj(map[string]*schema{"q": textArg("the words to look for")}, "q"),
		// After "--" the words are only words, whatever they look like.
		argv: func(a args) ([]string, []byte) { return []string{"items", "search", "--", a.str("q")}, nil }},
	{name: "items_get", cmd: "items", desc: sentence("items", "Show one card"), input: obj(map[string]*schema{"id": idArg("the card's id")}, "id"), argv: onID("items", "get")},
	{name: "items_add", cmd: "items", desc: sentence("items", "Add cards"),
		input: func() *schema {
			s := obj(map[string]*schema{
				"question":      textArg("the question"),
				"answer":        textArg("the correct answer"),
				"idea":          textArg("the idea it belongs to (existing or new)"),
				"summary":       strArg("a line about the idea"),
				"exact":         boolArg("judge word for word"),
				"source":        strArg("where the cards come from"),
				"tags":          listArg("related tags", &schema{Type: "string"}),
				"related_ideas": listArg("titles of related ideas", &schema{Type: "string"}),
				"items":         listArg("several cards at once, as the items of the POST /api/v1/items body (instead of question, answer and idea)", cardSchema),
			})
			s.OneOf = needs([]string{"question", "answer", "idea"}, []string{"items"})
			return s
		}(),
		argv: func(a args) ([]string, []byte) {
			if a.has("items") {
				raw, _ := json.Marshal(a["items"])
				return a.flagIf([]string{"items", "add", "--file=-"}, "source", "source"), raw
			}
			argv := []string{"items", "add"}
			for _, k := range []string{"question", "answer", "idea", "summary", "source"} {
				argv = a.flagIf(argv, k, k)
			}
			argv = a.flagIf(argv, "exact", "exact")
			for _, list := range []struct{ arg, flag string }{{"tags", "tag"}, {"related_ideas", "related-idea"}} {
				l, _ := a[list.arg].([]any)
				for _, v := range l {
					argv = append(argv, "--"+list.flag+"="+v.(string))
				}
			}
			return argv, nil
		}},
	{name: "items_edit", cmd: "items", desc: sentence("items", "Change a card"),
		input: func() *schema {
			s := obj(map[string]*schema{
				"id":       idArg("the card's id"),
				"question": strArg("the new question"),
				"answer":   strArg("the new correct answer"),
				"idea":     strArg("the idea to move it to (existing or new)"),
				"exact":    boolArg("judge word for word (false to stop)"),
			}, "id")
			s.AnyOf = needs([]string{"question"}, []string{"answer"}, []string{"idea"}, []string{"exact"})
			return s
		}(),
		argv: func(a args) ([]string, []byte) {
			argv := []string{"items", "edit", a.num("id")}
			for _, k := range []string{"question", "answer", "idea", "exact"} {
				argv = a.flagIf(argv, k, k)
			}
			return argv, nil
		}},
	{name: "items_delete", cmd: "items", desc: sentence("items", "Remove a card"), input: obj(map[string]*schema{"id": idArg("the card's id")}, "id"), argv: onID("items", "delete")},
	{name: "items_restore", cmd: "items", desc: sentence("items", "Bring back a card"), input: obj(map[string]*schema{"id": idArg("the card's id")}, "id"), argv: onID("items", "restore")},
	{name: "items_snooze", cmd: "items", desc: sentence("items", "Put a card away"), input: obj(map[string]*schema{"id": idArg("the card's id")}, "id"), argv: onID("items", "snooze")},
	{name: "removed", cmd: "removed", desc: sentence("removed", "List the cards and ideas"), input: obj(nil), argv: fixed("removed")},
	{name: "shelf", cmd: "shelf", desc: sentence("shelf", "List the starter sets"), input: obj(nil), argv: fixed("shelf")},
	{name: "shelf_add", cmd: "shelf", desc: sentence("shelf", "Add one starter set"),
		input: obj(map[string]*schema{"slug": {Type: "string", Description: "the starter set's slug, from shelf", Pattern: `^[a-z0-9]+(-[a-z0-9]+)*$`}}, "slug"),
		argv:  func(a args) ([]string, []byte) { return []string{"shelf", "add", a.str("slug")}, nil }},
	{name: "due", cmd: "due", desc: sentence("due", "Press Study"),
		input: obj(map[string]*schema{"idea": idArg("study only this idea and its sub-ideas")}),
		argv:  func(a args) ([]string, []byte) { return a.flagIf([]string{"due"}, "idea", "idea"), nil }},
	{name: "review", cmd: "review", desc: sentence("review", "Answer the waiting card"),
		input: obj(map[string]*schema{
			"item_id": idArg("the waiting card's id, from due"),
			"answer":  strArg(`the answer; "" is a blank attempt`),
		}, "item_id", "answer"),
		argv: func(a args) ([]string, []byte) {
			return []string{"review", a.num("item_id"), "--answer=" + a.str("answer")}, nil
		}},
	{name: "again", cmd: "again", desc: sentence("again", `"Again" on an exact text`),
		input: obj(map[string]*schema{
			"item_id": idArg("the exact text's card id, just answered"),
			"answer":  strArg(`the answer; "" is a blank attempt`),
		}, "item_id", "answer"),
		argv: func(a args) ([]string, []byte) {
			return []string{"again", a.num("item_id"), "--answer=" + a.str("answer")}, nil
		}},
	{name: "explain", cmd: "explain", desc: sentence("explain", "Ask Why?"),
		input: func() *schema {
			s := obj(map[string]*schema{
				"review_id": idArg("the judged answer's review id"),
				"item_id":   idArg("a card whose latest review to explain"),
			})
			s.OneOf = needs([]string{"review_id"}, []string{"item_id"})
			return s
		}(),
		argv: func(a args) ([]string, []byte) {
			if a.has("item_id") {
				return []string{"explain", "--item=" + a.num("item_id")}, nil
			}
			return []string{"explain", a.num("review_id")}, nil
		}},
	{name: "export", cmd: "export", desc: sentence("export", "Download everything"),
		input: obj(map[string]*schema{"format": {Type: "string", Description: "json, the only format a tool returns", Enum: []string{"json"}, Default: "json"}}),
		argv:  func(a args) ([]string, []byte) { return []string{"export", "--format=json"}, nil }},
}

var toolByName = func() map[string]*tool {
	m := map[string]*tool{}
	for i := range tools {
		m[tools[i].name] = &tools[i]
	}
	return m
}()

// rpcError is a JSON-RPC error to send back.
type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *rpcError) Error() string { return e.Message }

func invalidParams(format string, a ...any) *rpcError {
	return &rpcError{Code: rpcInvalidParams, Message: fmt.Sprintf(format, a...)}
}

// mcpServer is one scry-cli mcp session.
type mcpServer struct {
	r       *run
	urlFlag string
	out     io.Writer
}

// serveMCP reads one JSON-RPC message per line until stdin closes.
func (r *run) serveMCP(urlFlag string) error {
	if r.env.Stdin == nil {
		return nil
	}
	s := &mcpServer{r: r, urlFlag: urlFlag, out: r.env.Stdout}
	in := bufio.NewReaderSize(r.env.Stdin, 64<<10)
	for {
		line, err := in.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			if werr := s.handle(line); werr != nil {
				return werr
			}
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return &fail{code: ExitFailure, msg: "reading stdin failed: " + err.Error()}
		}
	}
}

// send writes one message on its own line. The token is redacted from the
// line as a last guard; nothing in it should ever hold the token.
func (s *mcpServer) send(msg any) error {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(msg); err != nil {
		return err
	}
	line := s.r.redact(buf.String())
	_, err := io.WriteString(s.out, line)
	return err
}

func (s *mcpServer) reply(id json.RawMessage, result any) error {
	return s.send(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
}

func (s *mcpServer) fail(id json.RawMessage, e *rpcError) error {
	if id == nil {
		id = json.RawMessage("null")
	}
	return s.send(map[string]any{"jsonrpc": "2.0", "id": id, "error": e})
}

// handle answers one line. A message without an id is a notification and
// gets no reply at all; neither does a response (scry-cli mcp sends no
// requests, so there is nothing for one to answer).
func (s *mcpServer) handle(line []byte) error {
	line = bytes.TrimSpace(line)
	if !json.Valid(line) {
		return s.fail(nil, &rpcError{Code: rpcParse, Message: "parse error: the line is not JSON"})
	}
	if line[0] != '{' {
		return s.fail(nil, &rpcError{Code: rpcInvalidRequest, Message: "invalid request: send one JSON-RPC object per line (batches are not part of MCP " + mcpProtocol + ")"})
	}
	var msg map[string]json.RawMessage
	if err := json.Unmarshal(line, &msg); err != nil {
		return s.fail(nil, &rpcError{Code: rpcParse, Message: "parse error: the line is not JSON"})
	}
	rawID, hasID := msg["id"]
	rawMethod, hasMethod := msg["method"]
	if !hasID {
		return nil // a notification (notifications/initialized, cancelled, ...)
	}
	_, isResult := msg["result"]
	_, isError := msg["error"]
	if !hasMethod && (isResult || isError) {
		return nil // a response
	}
	id := json.RawMessage(bytes.TrimSpace(rawID))
	if len(id) == 0 || (id[0] != '"' && id[0] != '-' && (id[0] < '0' || id[0] > '9')) {
		return s.fail(nil, &rpcError{Code: rpcInvalidRequest, Message: "invalid request: id must be a string or a number"})
	}
	var version, method string
	if json.Unmarshal(msg["jsonrpc"], &version) != nil || version != "2.0" {
		return s.fail(id, &rpcError{Code: rpcInvalidRequest, Message: `invalid request: "jsonrpc" must be "2.0"`})
	}
	if !hasMethod || json.Unmarshal(rawMethod, &method) != nil || method == "" {
		return s.fail(id, &rpcError{Code: rpcInvalidRequest, Message: `invalid request: "method" must be a string`})
	}
	params := msg["params"]
	switch method {
	case "initialize":
		return s.initialize(id, params)
	case "ping":
		return s.reply(id, map[string]any{})
	case "tools/list":
		return s.reply(id, map[string]any{"tools": toolList()})
	case "tools/call":
		result, e := s.call(params)
		if e != nil {
			return s.fail(id, e)
		}
		return s.reply(id, result)
	}
	return s.fail(id, &rpcError{Code: rpcNoMethod, Message: fmt.Sprintf("method not found: scry-cli mcp serves initialize, ping, tools/list and tools/call, not %q", method)})
}

func (s *mcpServer) initialize(id json.RawMessage, params json.RawMessage) error {
	var p struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if len(params) > 0 && string(params) != "null" {
		if err := json.Unmarshal(params, &p); err != nil {
			return s.fail(id, invalidParams("initialize: params must be an object with a protocolVersion string"))
		}
	}
	version := mcpProtocol
	if mcpProtocols[p.ProtocolVersion] {
		version = p.ProtocolVersion
	}
	return s.reply(id, map[string]any{
		"protocolVersion": version,
		"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
		"serverInfo":      map[string]any{"name": "scry-cli", "version": Version},
		"instructions":    "Scry's tools act on one learner's library through the API token in SCRY_API_TOKEN. Study with due, then review the waiting card's item_id; the answer is judged by a model.",
	})
}

func toolList() []map[string]any {
	out := make([]map[string]any, 0, len(tools))
	for _, t := range tools {
		out = append(out, map[string]any{"name": t.name, "description": t.desc, "inputSchema": t.input})
	}
	return out
}

// call runs one tools/call. Arguments that break the tool's schema are a
// JSON-RPC error and nothing is sent to Scry. A request Scry refuses is a
// tool result with isError, carrying the command's error object.
func (s *mcpServer) call(params json.RawMessage) (map[string]any, *rpcError) {
	var p struct {
		Name      *string         `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if len(params) == 0 || params[0] != '{' || json.Unmarshal(params, &p) != nil || p.Name == nil {
		return nil, invalidParams(`tools/call: params must be an object with the tool's "name" (a string) and its "arguments" (an object)`)
	}
	t, ok := toolByName[*p.Name]
	if !ok {
		return nil, invalidParams("unknown tool %q: tools/list names every tool", s.r.redact(*p.Name))
	}
	var a args
	raw := bytes.TrimSpace(p.Arguments)
	if len(raw) == 0 || string(raw) == "null" {
		a = args{}
	} else {
		if raw[0] != '{' {
			return nil, invalidParams("%s: arguments must be an object", t.name)
		}
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		var m map[string]any
		if err := dec.Decode(&m); err != nil {
			return nil, invalidParams("%s: arguments must be an object", t.name)
		}
		a = m
	}
	if e := check(t, a); e != nil {
		return nil, e
	}
	argv, stdin := t.argv(a)
	return s.run(argv, stdin), nil
}

// check holds arguments to the tool's schema, and to what the command
// itself would refuse before sending anything.
func check(t *tool, a args) *rpcError {
	if err := validate("", map[string]any(a), t.input); err != nil {
		return invalidParams("%s: %s", t.name, err.Error())
	}
	if t.name == "items_add" && a.has("items") {
		for _, k := range []string{"question", "answer", "idea", "summary", "exact", "tags", "related_ideas"} {
			if a.has(k) {
				return invalidParams("items_add: argument %q is for one card; with items, put it in each card", k)
			}
		}
	}
	return nil
}

// validate holds v to s; the error names the argument.
func validate(path string, v any, s *schema) error {
	name := func() string {
		if path == "" {
			return "the arguments"
		}
		return fmt.Sprintf("argument %q", path)
	}
	if v == nil {
		return fmt.Errorf("%s must be %s, not null", name(), article(s.Type))
	}
	switch s.Type {
	case "object":
		m, ok := v.(map[string]any)
		if !ok {
			return fmt.Errorf("%s must be an object", name())
		}
		keys := make([]string, 0, len(m))
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			ps, ok := s.Properties[k]
			if !ok {
				if s.AdditionalProperties != nil && !*s.AdditionalProperties {
					return fmt.Errorf("unknown argument %q (it takes %s)", join(path, k), takes(s))
				}
				continue
			}
			if err := validate(join(path, k), m[k], ps); err != nil {
				return err
			}
		}
		for _, k := range s.Required {
			if _, ok := m[k]; !ok {
				return fmt.Errorf("missing required argument %q", join(path, k))
			}
		}
		if len(s.OneOf) > 0 {
			n, missing := 0, ""
			for _, alt := range s.OneOf {
				if lack := lacking(m, alt.Required); lack == "" {
					n++
				} else if missing == "" && anyOf(m, alt.Required) {
					missing = lack
				}
			}
			switch {
			case n == 0 && missing != "":
				return fmt.Errorf("missing required argument %q", join(path, missing))
			case n != 1:
				return fmt.Errorf("give %s", alternatives(s.OneOf, " or ", n > 1))
			}
		}
		if len(s.AnyOf) > 0 {
			n := 0
			for _, alt := range s.AnyOf {
				if lacking(m, alt.Required) == "" {
					n++
				}
			}
			if n == 0 {
				return fmt.Errorf("give at least one of %s", alternatives(s.AnyOf, ", ", false))
			}
		}
	case "array":
		l, ok := v.([]any)
		if !ok {
			return fmt.Errorf("%s must be an array", name())
		}
		for i, e := range l {
			if err := validate(fmt.Sprintf("%s[%d]", path, i), e, s.Items); err != nil {
				return err
			}
		}
	case "string":
		str, ok := v.(string)
		if !ok {
			return fmt.Errorf("%s must be a string", name())
		}
		if s.MinLength != nil && len([]rune(str)) < *s.MinLength {
			return fmt.Errorf("%s must not be empty", name())
		}
		if len(s.Enum) > 0 && !contains(s.Enum, str) {
			return fmt.Errorf("%s must be %s", name(), quoteList(s.Enum))
		}
		if s.Pattern != "" && !regexp.MustCompile(s.Pattern).MatchString(str) {
			return fmt.Errorf("%s must match %s", name(), s.Pattern)
		}
	case "integer":
		n, ok := integer(v)
		if !ok {
			return fmt.Errorf("%s must be a whole number", name())
		}
		if s.Minimum != nil && n < *s.Minimum {
			return fmt.Errorf("%s must be %d or more", name(), *s.Minimum)
		}
	case "boolean":
		if _, ok := v.(bool); !ok {
			return fmt.Errorf("%s must be true or false", name())
		}
	}
	return nil
}

func join(path, k string) string {
	if path == "" {
		return k
	}
	return path + "." + k
}

func article(typ string) string {
	switch typ {
	case "object", "array", "integer":
		return "an " + typ
	case "boolean":
		return "true or false"
	}
	return "a " + typ
}

func takes(s *schema) string {
	if len(s.Properties) == 0 {
		return "no arguments"
	}
	keys := make([]string, 0, len(s.Properties))
	for k := range s.Properties {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return strings.Join(keys, ", ")
}

func lacking(m map[string]any, required []string) string {
	for _, k := range required {
		if _, ok := m[k]; !ok {
			return k
		}
	}
	return ""
}

func anyOf(m map[string]any, keys []string) bool {
	for _, k := range keys {
		if _, ok := m[k]; ok {
			return true
		}
	}
	return false
}

func alternatives(alts []*schema, sep string, notBoth bool) string {
	parts := make([]string, len(alts))
	for i, a := range alts {
		parts[i] = strings.Join(a.Required, ", ")
	}
	s := strings.Join(parts, sep)
	if notBoth {
		s += ", not both"
	}
	return s
}

func contains(l []string, s string) bool {
	for _, v := range l {
		if v == s {
			return true
		}
	}
	return false
}

func quoteList(l []string) string {
	q := make([]string, len(l))
	for i, v := range l {
		q[i] = strconv.Quote(v)
	}
	return strings.Join(q, " or ")
}

// integer reads a JSON number that is a whole number (1 and 1.0 alike).
func integer(v any) (int64, bool) {
	n, ok := v.(json.Number)
	if !ok {
		return 0, false
	}
	if i, err := strconv.ParseInt(n.String(), 10, 64); err == nil {
		return i, true
	}
	f, err := strconv.ParseFloat(n.String(), 64)
	if err != nil || f != math.Trunc(f) || math.Abs(f) > 1<<53 {
		return 0, false
	}
	return int64(f), true
}

// run is one tool call: the command, in-process under --json, with this
// session's environment, HTTP client and token rules. Its stdout (or, on a
// failure, its JSON error object on stderr) is the result, the token
// redacted from every string in it.
func (s *mcpServer) run(argv []string, stdin []byte) map[string]any {
	full := []string{"--json"}
	if s.urlFlag != "" {
		full = append(full, "--url="+s.urlFlag)
	}
	full = append(full, argv...)
	var out, errb bytes.Buffer
	code := Run(Env{Args: full, Getenv: s.r.env.Getenv, Stdin: bytes.NewReader(stdin), Stdout: &out, Stderr: &errb, HTTP: s.r.env.HTTP})
	raw, isError := out.Bytes(), code != ExitOK
	if isError {
		raw = errb.Bytes()
	}
	value, ok := s.decode(raw)
	if !ok {
		isError = true
		value = map[string]any{"error": "scry-cli could not read the command's output as JSON", "exit": ExitFailure}
		if code != ExitOK {
			value["exit"] = code
		}
	}
	text, _ := marshalLine(value)
	result := map[string]any{
		"content":           []any{map[string]any{"type": "text", "text": text}},
		"structuredContent": value,
		"isError":           isError,
	}
	return result
}

// decode reads one JSON object and redacts the token from it.
func (s *mcpServer) decode(raw []byte) (map[string]any, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, false
	}
	m, ok := s.redactValue(v).(map[string]any)
	return m, ok
}

// redactValue replaces the token in every string and key.
func (s *mcpServer) redactValue(v any) any {
	switch x := v.(type) {
	case string:
		return s.r.redact(x)
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, e := range x {
			out[s.r.redact(k)] = s.redactValue(e)
		}
		return out
	case []any:
		for i, e := range x {
			x[i] = s.redactValue(e)
		}
		return x
	}
	return v
}

func marshalLine(v any) (string, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buf.String(), "\n"), nil
}
