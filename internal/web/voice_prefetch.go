package web

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"scry/internal/store"
)

type voicePrefetch struct {
	Cursor              string `json:"cursor"`
	RecommendedRefillAt int    `json:"recommended_refill_at"`
	HasMore             bool   `json:"has_more"`
}

func newVoicePrefetch(due store.AgentDue, excluded []int64) voicePrefetch {
	if due.Total <= len(due.Cards) {
		return voicePrefetch{}
	}
	ids := make([]int64, 0, len(excluded)+len(due.Cards))
	ids = append(ids, excluded...)
	for _, card := range due.Cards {
		ids = append(ids, card.ID)
	}
	slices.Sort(ids)
	// A slice of int64s always marshals successfully.
	raw, _ := json.Marshal(slices.Compact(ids))
	return voicePrefetch{
		Cursor:              base64.RawURLEncoding.EncodeToString(raw),
		RecommendedRefillAt: min(2, len(due.Cards)),
		HasMore:             true,
	}
}

func validVoiceIDs(ids []int64) bool {
	return !slices.ContainsFunc(ids, func(id int64) bool { return id <= 0 })
}

func voiceExclusions(query url.Values) ([]int64, error) {
	var ids []int64
	if cursors := query["cursor"]; len(cursors) != 0 {
		if len(cursors) != 1 || cursors[0] == "" {
			return nil, errors.New("send one nonempty prefetch cursor")
		}
		raw, err := base64.RawURLEncoding.DecodeString(cursors[0])
		if err != nil || json.Unmarshal(raw, &ids) != nil || len(ids) == 0 || !validVoiceIDs(ids) {
			return nil, errors.New("invalid prefetch cursor")
		}
	}
	for _, values := range query["exclude_ids"] {
		for value := range strings.SplitSeq(values, ",") {
			id, err := strconv.ParseInt(value, 10, 64)
			if err != nil || id <= 0 {
				return nil, errors.New("exclude_ids must contain positive card IDs")
			}
			ids = append(ids, id)
		}
	}
	return ids, nil
}
