package store

import "context"

type historyActorKey struct{}
type historyTimingKey struct{}

// WithAgentActor carries the authenticated token identity, never a credential.
func WithAgentActor(ctx context.Context, t AgentToken) context.Context {
	return context.WithValue(ctx, historyActorKey{}, t)
}

// AnswerTiming stores aggregate milliseconds only. Elapsed includes
// prefetch and transport. Visible excludes hidden time and includes Typing.
type AnswerTiming struct {
	Elapsed int64 `json:"elapsed_ms"`
	Visible int64 `json:"visible_ms"`
	Hidden  int64 `json:"hidden_ms"`
	Typing  int64 `json:"typing_ms"`
}

func WithAnswerTiming(ctx context.Context, m AnswerTiming) context.Context {
	return context.WithValue(ctx, historyTimingKey{}, m)
}
