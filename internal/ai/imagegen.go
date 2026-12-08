package ai

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"scry/internal/safeerr"
)

const (
	NanoBananaModel = "google/gemini-nano-banana-3"
	ImageSize1K     = "1K"
	MaxImageBytes   = 8 << 20
)

type ImageRequest struct {
	Prompt string
	Size   string
	// Images holds the edit source first, followed by any reference layers.
	Images [][]byte
}

type ImageResult struct {
	PNG        []byte
	CostMicros *int64
}

type ImageGenerator interface {
	EstimateCostCents() int64
	Generate(context.Context, ImageRequest) (ImageResult, error)
}

type NanoBananaGenerator struct {
	key     string
	BaseURL string
	Client  *http.Client
}

func NewNanoBananaGenerator(key string) *NanoBananaGenerator { return &NanoBananaGenerator{key: key} }

func (*NanoBananaGenerator) EstimateCostCents() int64 { return 4 }

func (g *NanoBananaGenerator) Generate(ctx context.Context, in ImageRequest) (ImageResult, error) {
	type imageURL struct {
		URL string `json:"url"`
	}
	type part struct {
		Type  string    `json:"type"`
		Text  string    `json:"text,omitempty"`
		Image *imageURL `json:"image_url,omitempty"`
	}
	var content any = in.Prompt
	if len(in.Images) > 0 {
		parts := []part{{Type: "text", Text: in.Prompt}}
		for _, source := range in.Images {
			parts = append(parts, part{Type: "image_url", Image: &imageURL{"data:image/png;base64," + base64.StdEncoding.EncodeToString(source)}})
		}
		content = parts
	}
	payload, err := json.Marshal(map[string]any{
		"model": NanoBananaModel, "modalities": []string{"image", "text"},
		"image_config": map[string]string{"aspect_ratio": "1:1", "image_size": in.Size},
		"messages":     []map[string]any{{"role": "user", "content": content}},
	})
	if err != nil {
		return ImageResult{}, err
	}
	base := g.BaseURL
	if base == "" {
		base = defaultRouterBase
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v1/chat/completions", bytes.NewReader(payload))
	if err != nil {
		return ImageResult{}, errors.New("invalid image generation endpoint")
	}
	setRouterHeaders(req, g.key)
	client := g.Client
	if client == nil {
		client = &http.Client{Timeout: 75 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	resp, err := client.Do(req)
	if err != nil {
		return ImageResult{}, errors.New("image provider unreachable")
	}
	defer resp.Body.Close()
	var out struct {
		Error *struct {
			Message any `json:"message"`
		} `json:"error"`
		Usage   *routerUsage `json:"usage"`
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct {
				Images []struct {
					Image imageURL `json:"image_url"`
				} `json:"images"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*MaxImageBytes)).Decode(&out); err != nil {
		return ImageResult{}, fmt.Errorf("unreadable image provider response (status %d)", resp.StatusCode)
	}
	var use Usage
	out.Usage.apply(&use)
	result := ImageResult{CostMicros: use.CostMicros}
	if resp.StatusCode != http.StatusOK || out.Error != nil {
		if out.Error != nil {
			message, _ := out.Error.Message.(string)
			if summary := imageErrorSummary(message, g.key); summary != "" {
				return result, fmt.Errorf("image provider status %d: %s", resp.StatusCode, summary)
			}
		}
		return result, fmt.Errorf("image provider status %d", resp.StatusCode)
	}
	if len(out.Choices) != 1 || len(out.Choices[0].Message.Images) != 1 {
		return result, errors.New("image provider did not return one image")
	}
	choice := out.Choices[0]
	if choice.FinishReason == "content_filter" || choice.FinishReason == "error" {
		return result, errors.New("image provider declined generation")
	}
	kind, data, ok := strings.Cut(choice.Message.Images[0].Image.URL, ",")
	if !ok || (kind != "data:image/png;base64" && kind != "data:image/jpeg;base64") || len(data) > base64.StdEncoding.EncodedLen(MaxImageBytes) {
		return result, errors.New("invalid image provider data URL")
	}
	raw, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return result, errors.New("invalid image provider data")
	}
	result.PNG, err = cleanPNG(raw)
	return result, err
}

func imageErrorSummary(message, key string) string {
	message = safeerr.RedactString(message, key)
	message = strings.Join(strings.FieldsFunc(message, func(r rune) bool {
		return r == ' ' || !unicode.IsPrint(r)
	}), " ")
	const limit = 200
	if len(message) > limit {
		end := limit
		for !utf8.RuneStart(message[end]) {
			end--
		}
		message = strings.TrimSpace(message[:end])
	}
	return message
}

// cleanPNG validates bounds before allocating pixels and re-encodes the image
// so EXIF, text chunks and other provider metadata never reach the learner.
func cleanPNG(raw []byte) ([]byte, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 2048 || cfg.Height > 2048 {
		return nil, errors.New("invalid image provider dimensions")
	}
	im, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, errors.New("invalid image provider pixels")
	}
	var b bytes.Buffer
	if err := png.Encode(&b, im); err != nil || b.Len() > MaxImageBytes {
		return nil, errors.New("could not encode generated image")
	}
	return b.Bytes(), nil
}

// FakeImageGenerator draws a deterministic diagram with the same geometry
// on edits. It exercises the full media path without a provider or charge.
type FakeImageGenerator struct{}

func (FakeImageGenerator) EstimateCostCents() int64 { return 0 }

func (FakeImageGenerator) Generate(ctx context.Context, in ImageRequest) (ImageResult, error) {
	if err := ctx.Err(); err != nil {
		return ImageResult{}, err
	}
	ink := color.RGBA{31, 57, 91, 255}
	paper := color.RGBA{245, 242, 233, 255}
	im := image.NewRGBA(image.Rect(0, 0, 640, 384))
	fill := func(r image.Rectangle, c color.Color) {
		draw.Draw(im, r, image.NewUniform(c), image.Point{}, draw.Src)
	}
	fill(im.Bounds(), paper)
	if len(in.Images) > 0 {
		source, err := png.Decode(bytes.NewReader(in.Images[0]))
		if err != nil {
			return ImageResult{}, err
		}
		draw.Draw(im, im.Bounds(), source, source.Bounds().Min, draw.Src)
	} else {
		fill(image.Rect(110, 188, 530, 196), ink)
		for _, x := range []int{110, 320, 530} {
			fill(image.Rect(x-45, 147, x+45, 237), ink)
			fill(image.Rect(x-37, 155, x+37, 229), paper)
		}
	}
	digest := sha256.New()
	digest.Write([]byte(in.Prompt))
	for _, source := range in.Images {
		sum := sha256.Sum256(source)
		digest.Write(sum[:])
	}
	sum := digest.Sum(nil)
	fill(image.Rect(303, 175, 337, 209), color.RGBA{sum[0], sum[1], sum[2], 255})
	var b bytes.Buffer
	err := png.Encode(&b, im)
	var zero int64
	return ImageResult{PNG: b.Bytes(), CostMicros: &zero}, err
}
