package llm

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGroqRetriesThenTracksUsage(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"{}"}}],"usage":{"prompt_tokens":7,"completion_tokens":2}}`))
	}))
	defer srv.Close()

	g, err := NewGroq("k", "m", 10)
	if err != nil {
		t.Fatal(err)
	}
	g.URL, g.MinInterval, g.Backoff = srv.URL, 0, 0
	out, err := g.Generate(context.Background(), []Message{{Role: "user", Content: "hi"}})
	if err != nil || out != "{}" {
		t.Fatalf("out=%q err=%v", out, err)
	}
	if u := g.Usage(); u.Requests != 2 || u.PromptTokens != 7 {
		t.Fatalf("usage=%+v", u)
	}
}
