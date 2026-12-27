package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	groqURL         = "https://api.groq.com/openai/v1/chat/completions"
	maxAttempts     = 3
	maxContextChars = 12000
)

type Groq struct {
	URL         string
	HTTP        *http.Client
	MinInterval time.Duration // minimum spacing between requests
	Backoff     time.Duration

	apiKey    string
	model     string
	maxTokens int

	gate  sync.Mutex // serialises requests
	last  time.Time
	mu    sync.Mutex
	usage Usage
}

func NewGroq(apiKey, model string, maxTokens int) (*Groq, error) {
	if apiKey == "" || model == "" {
		return nil, errors.New("GROQ_API_KEY dan GROQ_MODEL wajib diisi")
	}
	if maxTokens <= 0 {
		maxTokens = 250
	}
	return &Groq{
		URL:         groqURL,
		HTTP:        &http.Client{Timeout: 30 * time.Second},
		MinInterval: 2 * time.Second,
		Backoff:     time.Second,
		apiKey:      apiKey,
		model:       model,
		maxTokens:   maxTokens,
	}, nil
}

func (g *Groq) Usage() Usage {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.usage
}

// trim keeps the first (system) message and as many of the newest messages as fit.
func trim(messages []Message) []Message {
	if len(messages) < 3 {
		return messages
	}
	size := len(messages[0].Content)
	start := len(messages) - 1
	size += len(messages[start].Content)
	for start > 1 && size+len(messages[start-1].Content) <= maxContextChars {
		start--
		size += len(messages[start].Content)
	}
	return append([]Message{messages[0]}, messages[start:]...)
}

func wait(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (g *Groq) Generate(ctx context.Context, messages []Message) (string, error) {
	if len(messages) == 0 {
		return "", errors.New("groq: pesan kosong")
	}
	body, err := json.Marshal(map[string]any{
		"model":                 g.model,
		"messages":              trim(messages),
		"max_completion_tokens": g.maxTokens,
		"response_format":       map[string]string{"type": "json_object"},
	})
	if err != nil {
		return "", err
	}

	g.gate.Lock()
	defer g.gate.Unlock()

	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if err := wait(ctx, g.MinInterval-time.Since(g.last)); err != nil {
			return "", err
		}
		g.last = time.Now()
		text, retryAfter, retry, err := g.do(ctx, body)
		if err == nil {
			return text, nil
		}
		lastErr = err
		g.mu.Lock()
		g.usage.Failures++
		g.mu.Unlock()
		if !retry || attempt == maxAttempts-1 {
			break
		}
		delay := g.Backoff << attempt
		if retryAfter > delay {
			delay = retryAfter
		}
		if delay > 30*time.Second {
			break
		}
		if err := wait(ctx, delay); err != nil {
			return "", err
		}
	}
	return "", lastErr
}

func (g *Groq) do(ctx context.Context, body []byte) (string, time.Duration, bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.URL, bytes.NewReader(body))
	if err != nil {
		return "", 0, false, err
	}
	req.Header.Set("Authorization", "Bearer "+g.apiKey)
	req.Header.Set("Content-Type", "application/json")

	g.mu.Lock()
	g.usage.Requests++
	g.mu.Unlock()

	res, err := g.HTTP.Do(req)
	if err != nil {
		return "", 0, ctx.Err() == nil, fmt.Errorf("groq: %w", err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", 0, true, fmt.Errorf("groq: %w", err)
	}
	if res.StatusCode != http.StatusOK {
		seconds, _ := strconv.ParseFloat(res.Header.Get("retry-after"), 64)
		retry := res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500
		snippet := string(data)
		if len(snippet) > 300 {
			snippet = snippet[:300]
		}
		return "", time.Duration(seconds * float64(time.Second)), retry,
			fmt.Errorf("groq: HTTP %d: %s", res.StatusCode, snippet)
	}

	var out struct {
		Choices []struct {
			Message Message `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int64 `json:"prompt_tokens"`
			CompletionTokens int64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return "", 0, false, fmt.Errorf("groq: respons tidak valid: %w", err)
	}
	g.mu.Lock()
	g.usage.PromptTokens += out.Usage.PromptTokens
	g.usage.CompletionTokens += out.Usage.CompletionTokens
	g.mu.Unlock()
	if len(out.Choices) == 0 || strings.TrimSpace(out.Choices[0].Message.Content) == "" {
		return "", 0, false, errors.New("groq: respons kosong (coba naikkan GROQ_MAX_TOKENS)")
	}
	return out.Choices[0].Message.Content, 0, false, nil
}
