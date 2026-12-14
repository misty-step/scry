package web

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

const (
	mcpPath    = "/mcp"
	mcpVersion = "2025-11-25"
)

func supportedMCPVersion(version string) bool {
	return version == mcpVersion || version == "2025-06-18" || version == "2025-03-26"
}

type mcpRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

func mcpResult(w http.ResponseWriter, id json.RawMessage, value any) {
	writeJSON(w, http.StatusOK, object{"jsonrpc": "2.0", "id": id, "result": value})
}

func mcpError(w http.ResponseWriter, id json.RawMessage, code int, message string) {
	writeJSON(w, http.StatusOK, object{"jsonrpc": "2.0", "id": id, "error": object{"code": code, "message": message}})
}

func (s *Server) mcp(w http.ResponseWriter, r *http.Request) {
	// Browser clients may use the service's own origin. Reject cross-origin
	// requests even if they happen to carry valid credentials.
	if origins := r.Header.Values("Origin"); len(origins) != 0 &&
		(len(origins) != 1 || origins[0] != s.discoveryOrigin(r)) {
		apiError(w, http.StatusForbidden, "Origin is not allowed.")
		return
	}
	a := s.agentIdentity(w, r)
	if a == nil {
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		apiError(w, http.StatusMethodNotAllowed, "Send MCP messages using POST.")
		return
	}
	if version := r.Header.Get("MCP-Protocol-Version"); version != "" && !supportedMCPVersion(version) {
		apiError(w, http.StatusBadRequest, "Unsupported MCP-Protocol-Version.")
		return
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		apiError(w, http.StatusUnsupportedMediaType, "MCP requests use application/json.")
		return
	}
	raw, err := readLimited(r, 1<<20)
	if err != nil {
		apiError(w, http.StatusBadRequest, "Could not read the MCP message (maximum 1 MiB).")
		return
	}
	if !json.Valid(raw) {
		mcpError(w, nil, -32700, "Parse error.")
		return
	}
	var req mcpRequest
	if json.Unmarshal(raw, &req) != nil || req.JSONRPC != "2.0" || req.Method == "" || !validMCPID(req.ID) {
		mcpError(w, nil, -32600, "Invalid JSON-RPC request.")
		return
	}
	if len(req.ID) == 0 {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusAccepted)
		return
	}
	if req.ID[0] == '"' {
		var id string
		_ = json.Unmarshal(req.ID, &id)
		req.ID, _ = json.Marshal(string(redactAgentToken(r, []byte(id))))
	}
	if len(req.Params) > 0 && req.Params[0] != '{' {
		mcpError(w, req.ID, -32602, "Params must be an object.")
		return
	}
	switch req.Method {
	case "initialize":
		var params struct {
			Version string `json:"protocolVersion"`
		}
		if json.Unmarshal(req.Params, &params) != nil || params.Version == "" {
			mcpError(w, req.ID, -32602, "Specify protocolVersion.")
			return
		}
		if !supportedMCPVersion(params.Version) {
			params.Version = mcpVersion
		}
		mcpResult(w, req.ID, object{"protocolVersion": params.Version, "capabilities": object{"tools": object{}},
			"serverInfo": object{"name": "scry", "version": "1"}})
	case "ping":
		mcpResult(w, req.ID, object{})
	case "tools/list":
		var tools []object
		for _, op := range s.agentOperations() {
			tools = append(tools, op.tool())
		}
		mcpResult(w, req.ID, object{"tools": tools})
	case "tools/call":
		s.mcpCall(w, r, a, req)
	default:
		mcpError(w, req.ID, -32601, "Method not found.")
	}
}

func validMCPID(id json.RawMessage) bool {
	if len(id) == 0 || id[0] == '"' {
		return true
	}
	return !bytes.ContainsAny(id, ".eE") && (id[0] == '-' || id[0] >= '0' && id[0] <= '9')
}

func (s *Server) mcpCall(w http.ResponseWriter, r *http.Request, a *apiCtx, req mcpRequest) {
	var call struct {
		Name      string                     `json:"name"`
		Arguments map[string]json.RawMessage `json:"arguments"`
	}
	if decodeJSON(req.Params, &call) != nil {
		mcpError(w, req.ID, -32602, "Specify a tool name and an arguments object.")
		return
	}
	for _, op := range s.agentOperations() {
		if op.name != call.Name {
			continue
		}
		sub, err := op.mcpRequest(r, call.Arguments)
		if err != "" {
			mcpError(w, req.ID, -32602, err)
			return
		}
		out := &agentResponse{header: make(http.Header), status: http.StatusOK}
		s.dispatchAgent(out, sub, a, op)
		payload := redactAgentToken(r, bytes.TrimSpace(out.Bytes()))
		if !json.Valid(payload) {
			mcpError(w, req.ID, -32603, "Tool response unavailable.")
			return
		}
		result := object{"structuredContent": json.RawMessage(payload),
			"content": []object{{"type": "text", "text": string(payload)}}}
		if out.status >= 400 {
			result["isError"] = true
			result["structuredContent"] = object{"status": out.status, "details": json.RawMessage(payload)}
			status, _ := json.Marshal(result["structuredContent"])
			result["content"] = []object{{"type": "text", "text": string(status)}}
		}
		mcpResult(w, req.ID, result)
		return
	}
	mcpError(w, req.ID, -32602, "Unknown tool.")
}

func (op agentOperation) mcpRequest(r *http.Request, args map[string]json.RawMessage) (*http.Request, string) {
	input := op.tool()["inputSchema"].(object)
	fields := input["properties"].(object)
	if required, ok := input["required"].([]string); ok {
		for _, key := range required {
			if _, present := args[key]; !present {
				return nil, "Missing argument: " + key
			}
		}
	}
	if minFields, ok := input["minProperties"].(int); ok && len(args) < minFields {
		return nil, "Supply at least one field to update."
	}
	sub := r.Clone(r.Context())
	sub.Method = op.method
	sub.URL.Path = agentRoot + op.path
	sub.URL.RawPath = ""
	q := url.Values{}
	body := map[string]json.RawMessage{}
	for key, raw := range args {
		field, known := fields[key].(object)
		if !known {
			return nil, "Unknown argument."
		}
		var value string
		switch field["type"] {
		case "integer":
			n, err := strconv.ParseInt(string(raw), 10, 64)
			minimum, _ := field["minimum"].(int)
			if err != nil || n < int64(minimum) {
				return nil, "Invalid integer argument: " + key
			}
			value = strconv.FormatInt(n, 10)
		case "string":
			if json.Unmarshal(raw, &value) != nil || (field["minLength"] == 1 && strings.TrimSpace(value) == "") {
				return nil, "Invalid string argument: " + key
			}
		case "array":
			var values []int64
			if json.Unmarshal(raw, &values) != nil || values == nil || len(values) > field["maxItems"].(int) || slices.ContainsFunc(values, func(id int64) bool { return id < 1 }) {
				return nil, "Invalid image ID list: " + key
			}
		case "boolean":
			if string(raw) != "true" && string(raw) != "false" {
				return nil, "Invalid boolean argument: " + key
			}
		}
		switch {
		case key == "id":
			if strings.HasPrefix(op.path, "/proposals/") && !proposalID(value) {
				return nil, "Invalid proposal ID."
			}
			sub.SetPathValue("id", value)
			sub.URL.Path = strings.ReplaceAll(sub.URL.Path, "{id}", value)
		case op.body != nil:
			body[key] = raw
		default:
			q.Set(key, value)
		}
	}
	sub.URL.RawQuery = q.Encode()
	encoded, _ := json.Marshal(body)
	sub.Body = io.NopCloser(bytes.NewReader(encoded))
	sub.ContentLength = int64(len(encoded))
	return sub, ""
}

// Redact the current bearer if caller data or provider feedback echoed it.
func redactAgentToken(r *http.Request, raw []byte) []byte {
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token = strings.TrimSpace(token); token != "" {
		return bytes.ReplaceAll(raw, []byte(token), []byte("[redacted]"))
	}
	return raw
}

type agentResponse struct {
	bytes.Buffer
	header http.Header
	status int
}

func (w *agentResponse) Header() http.Header    { return w.header }
func (w *agentResponse) WriteHeader(status int) { w.status = status }
