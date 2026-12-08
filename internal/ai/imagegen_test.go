package ai

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image/png"
	"net/http"
	"net/http/httptest"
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

func TestNanoBananaVisualGeneratorUsesChatCompletionsAndEditInputs(t *testing.T) {
	base, err := (FakeImageGenerator{}).Generate(t.Context(), ImageRequest{Prompt: "Draw a diagram."})
	if err != nil {
		t.Fatal(err)
	}
	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(base.PNG)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/api/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer test-router-key" {
			t.Error("unexpected provider request")
		}
		var payload struct {
			Model       string
			Modalities  []string
			ImageConfig map[string]string `json:"image_config"`
			Messages    []struct {
				Role    string
				Content []struct {
					Type, Text string
					Image      struct{ URL string } `json:"image_url"`
				}
			}
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Error(err)
			w.WriteHeader(400)
			return
		}
		if payload.Model != NanoBananaModel || strings.Join(payload.Modalities, ",") != "image,text" || payload.ImageConfig["image_size"] != "1K" {
			t.Errorf("unexpected model configuration: %+v", payload)
		}
		if len(payload.Messages) != 1 || len(payload.Messages[0].Content) != 3 {
			t.Error("missing image parts")
		} else if parts := payload.Messages[0].Content; parts[0].Text != "Refine the outline." || parts[1].Image.URL != dataURL || parts[2].Image.URL != dataURL {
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
	out, err := g.Generate(context.Background(), ImageRequest{Prompt: "Refine the outline.", Size: ImageSize1K, Images: [][]byte{base.PNG, base.PNG}})
	if err != nil || out.CostMicros == nil || *out.CostMicros != 35000 {
		t.Fatalf("generation did not settle expected cost: %v, %v", out.CostMicros, err)
	}
	if _, err := png.Decode(bytes.NewReader(out.PNG)); err != nil {
		t.Fatal(err)
	}
}
