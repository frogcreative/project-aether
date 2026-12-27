// Package llm contains the language model adapter.
package llm

import "context"

type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type Provider interface {
	Generate(ctx context.Context, messages []Message) (string, error)
}

type Usage struct {
	Requests         int64
	Failures         int64
	PromptTokens     int64
	CompletionTokens int64
}
