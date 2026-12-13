package speech

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const GeminiModel = "gemini-transcribe-1"

// Gemini sends one recording directly to Google's synchronous transcription
// endpoint. Only the audio leaves Scry. No prompt, card text or vocabulary
// hints can steer a learner's answer toward the expected one.
type Gemini struct {
	APIKey string
	HTTP   *http.Client
}

func (Gemini) Name() string      { return "gemini" }
func (Gemini) ModelName() string { return GeminiModel }

func (g Gemini) Transcribe(ctx context.Context, a Audio) (string, error) {
	text, _, err := g.TranscribeMetered(ctx, a)
	return text, err
}

func (g Gemini) TranscribeMetered(ctx context.Context, a Audio) (string, *int64, error) {
	if err := ValidateAPIKey("SCRY_GEMINI_API_KEY", g.APIKey); err != nil {
		return "", nil, err
	}
	if _, err := Inspect(a.Data); err != nil {
		if errors.Is(err, ErrNoSpeech) {
			return "", nil, nil
		}
		return "", nil, err
	}
	part := map[string]any{"inlineData": map[string]any{"mimeType": "audio/wav", "data": a.Data}}
	body, err := json.Marshal(map[string]any{
		"contents":         []any{map[string]any{"parts": []any{part}}},
		"generationConfig": map[string]any{"audioTranscriptionConfig": struct{}{}},
	})
	if err != nil {
		return "", nil, errors.New("speech request could not be encoded")
	}
	const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + GeminiModel + ":generateContent"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return "", nil, errors.New("invalid speech endpoint")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", g.APIKey)
	resp, err := noRedirect(g.HTTP).Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return "", nil, ctx.Err()
		}
		return "", nil, errors.New("Gemini speech provider unreachable")
	}
	defer resp.Body.Close()
	// Transport errors and response bodies may echo headers or uploaded
	// audio. Keep them out of logs and alerts even when the request fails.
	if resp.StatusCode != http.StatusOK {
		return "", nil, fmt.Errorf("Gemini speech provider: status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxSpeechResponse+1))
	var out struct {
		Error         *json.RawMessage
		UsageMetadata *struct {
			PromptTokenCount     int32
			CandidatesTokenCount int32
		}
		Candidates []struct {
			FinishReason string
			Content      struct {
				Parts []struct {
					Text    *string
					Thought bool
				}
			}
		}
	}
	if err != nil || len(raw) > maxSpeechResponse || json.Unmarshal(raw, &out) != nil || out.Error != nil {
		return "", nil, errors.New("invalid Gemini speech response")
	}
	var cost *int64
	if u := out.UsageMetadata; u != nil && u.PromptTokenCount > 0 && u.CandidatesTokenCount >= 0 {
		// https://aistudio.google.com/docs/pricing#gemini-transcribe-1
		// $1.25/M audio tokens, $7.50/M text tokens. Round up once.
		micros := (5*int64(u.PromptTokenCount) + 30*int64(u.CandidatesTokenCount) + 3) / 4
		cost = &micros
	}
	if len(out.Candidates) == 0 {
		return "", cost, errors.New("Gemini returned no transcript")
	}
	c := out.Candidates[0]
	if c.FinishReason != "" && c.FinishReason != "STOP" {
		return "", cost, errors.New("Gemini returned an incomplete transcript")
	}
	var text strings.Builder
	found := false
	for _, p := range c.Content.Parts {
		if !p.Thought && p.Text != nil {
			text.WriteString(*p.Text)
			found = true
		}
	}
	if !found {
		return "", cost, errors.New("Gemini returned no transcript")
	}
	return strings.TrimSpace(text.String()), cost, nil
}
