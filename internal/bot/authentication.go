package bot

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"github.com/sandertv/gophertunnel/minecraft/auth"
	"golang.org/x/oauth2"
)

// savingSource writes refreshed Microsoft tokens back to disk (mode 0600).
type savingSource struct {
	mu   sync.Mutex
	src  oauth2.TokenSource
	path string
	last string
}

func (s *savingSource) Token() (*oauth2.Token, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, err := s.src.Token()
	if err != nil {
		return nil, err
	}
	if t.AccessToken != s.last {
		data, err := json.Marshal(t)
		if err != nil {
			return nil, err
		}
		if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
			return nil, err
		}
		if err := os.WriteFile(s.path, data, 0o600); err != nil {
			return nil, fmt.Errorf("simpan token: %w", err)
		}
		s.last = t.AccessToken
	}
	return t, nil
}

// login reuses the cached token, otherwise starts the Microsoft device-code flow.
func login(path string) (oauth2.TokenSource, error) {
	if data, err := os.ReadFile(path); err == nil {
		var t oauth2.Token
		if json.Unmarshal(data, &t) == nil {
			s := &savingSource{src: auth.RefreshTokenSource(&t), path: path}
			if _, err := s.Token(); err == nil {
				return s, nil
			}
		}
	}
	t, err := auth.RequestLiveTokenWriter(os.Stdout)
	if err != nil {
		return nil, fmt.Errorf("login Microsoft: %w", err)
	}
	s := &savingSource{src: auth.RefreshTokenSource(t), path: path}
	if _, err := s.Token(); err != nil {
		return nil, err
	}
	return s, nil
}
