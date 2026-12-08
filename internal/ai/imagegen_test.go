package ai

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/png"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestFakeVisualGeneratorIsDeterministicAndFree(t *testing.T) {
	g := FakeImageGenerator{}
	req := ImageRequest{Prompt: "Draw the linked shapes.", Size: ImageSize1K}
	a, err := g.Generate(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	b, err := g.Generate(t.Context(), req)
	if err != nil || !bytes.Equal(a.PNG, b.PNG) || *b.CostMicros != 0 || g.EstimateCostCents() != 0 {
		t.Fatal("fake output or cost changed", err)
	}
	if im, err := png.Decode(bytes.NewReader(a.PNG)); err != nil || im.Bounds().Dx() == 0 {
		t.Fatal("invalid PNG", err)
	}
	req.Prompt = "Use a different highlight."
	req.Images = [][]byte{a.PNG}
	c, err := g.Generate(t.Context(), req)
	if err != nil || bytes.Equal(a.PNG, c.PNG) {
		t.Fatal("edit did not change image", err)
	}
}

func TestNanoBananaVisualGeneratorUsesChatCompletions(t *testing.T) {
	base, err := (FakeImageGenerator{}).Generate(t.Context(), ImageRequest{Prompt: "Draw a diagram."})
	if err != nil {
		t.Fatal(err)
	}
	reference, err := (FakeImageGenerator{}).Generate(t.Context(), ImageRequest{Prompt: "Draw a reference diagram."})
	if err != nil {
		t.Fatal(err)
	}
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(base.PNG)
	referenceURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(reference.PNG)
	for _, tc := range []struct {
		name    string
		request ImageRequest
		content any
	}{
		{"prompt only", ImageRequest{Prompt: "Draw a diagram.", Size: ImageSize1K}, "Draw a diagram."},
		{
			"edit with references",
			ImageRequest{Prompt: "Refine the outline.", Size: "2K", Images: [][]byte{base.PNG, reference.PNG}},
			[]any{
				map[string]any{"type": "text", "text": "Refine the outline."},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": dataURL}},
				map[string]any{"type": "image_url", "image_url": map[string]any{"url": referenceURL}},
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "POST" || r.URL.Path != "/api/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer test-router-key" {
					t.Error("unexpected provider request")
				}
				var payload struct {
					Model       string
					Modalities  []string
					ImageConfig map[string]string `json:"image_config"`
					Provider    json.RawMessage
					Messages    []struct {
						Role    string
						Content any
					}
				}
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Error(err)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				wantConfig := map[string]string{"aspect_ratio": "1:1", "image_size": tc.request.Size}
				if payload.Model != NanoBananaModel || strings.Join(payload.Modalities, ",") != "image,text" || !reflect.DeepEqual(payload.ImageConfig, wantConfig) {
					t.Errorf("unexpected model configuration: %q, %v, %v", payload.Model, payload.Modalities, payload.ImageConfig)
				}
				if payload.Provider != nil {
					t.Errorf("request overrides default provider routing: %s", payload.Provider)
				}
				if len(payload.Messages) != 1 || payload.Messages[0].Role != "user" || !reflect.DeepEqual(payload.Messages[0].Content, tc.content) {
					t.Error("incorrect prompt or ordered image inputs")
				}
				_ = json.NewEncoder(w).Encode(map[string]any{
					"usage": map[string]any{"cost": .035},
					"choices": []any{map[string]any{"message": map[string]any{"images": []any{
						map[string]any{"image_url": map[string]string{"url": dataURL}},
					}}}},
				})
			}))
			defer server.Close()
			g := NewNanoBananaGenerator("test-router-key")
			g.BaseURL = server.URL
			out, err := g.Generate(t.Context(), tc.request)
			if err != nil || out.CostMicros == nil || *out.CostMicros != 35000 {
				t.Fatalf("generation did not settle expected cost: %v, %v", out.CostMicros, err)
			}
			if _, err := png.Decode(bytes.NewReader(out.PNG)); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestNanoBananaVisualGeneratorSummarizesProviderErrors(t *testing.T) {
	const key = "test-router+key"
	for _, tc := range []struct {
		name    string
		status  int
		body    map[string]any
		summary string
	}{
		{"http error", http.StatusBadRequest, map[string]any{"error": map[string]string{"message": "\r\nInvalid\tkey " + key + "\x00\u2028(test-router%2Bkey) "}}, "Invalid key [redacted] ([redacted])"},
		{"error object on success", http.StatusOK, map[string]any{"error": map[string]string{"message": "x" + strings.Repeat("界", 200)}}, "x" + strings.Repeat("界", 66)},
		{"non-text message", http.StatusBadGateway, map[string]any{"error": map[string]int{"message": 1}}, ""},
		{"no error object", http.StatusBadGateway, map[string]any{}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_ = json.NewEncoder(w).Encode(tc.body)
			}))
			defer server.Close()
			g := NewNanoBananaGenerator(key)
			g.BaseURL = server.URL
			_, err := g.Generate(t.Context(), ImageRequest{Prompt: "Draw a diagram.", Size: ImageSize1K})
			want := "image provider status " + strconv.Itoa(tc.status)
			if tc.summary != "" {
				want += ": " + tc.summary
			}
			if err == nil || err.Error() != want {
				t.Fatalf("got error %q, want %q", err, want)
			}
		})
	}
}
