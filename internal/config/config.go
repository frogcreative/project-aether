// Package config loads configs/config.json, .env and environment variables.
package config

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/frogcreative/project-aether/internal/ui"
)

type Config struct {
	Server              string    `json:"server"`
	DatabasePath        string    `json:"database_path"`
	TokenPath           string    `json:"token_path"`
	PlanIntervalSeconds int       `json:"plan_interval_seconds"`
	AutoConnect         bool      `json:"auto_connect"`
	BlockStatesPath     string    `json:"block_states_path"`
	AllowBreaking       bool      `json:"allow_breaking"`
	AllowBuilding       bool      `json:"allow_building"`
	AllowHunting        bool      `json:"allow_hunting"`
	AutoUI              bool      `json:"auto_ui"`
	UIRules             []ui.Rule `json:"ui_rules"`

	ServerPassword string `json:"-"`

	GroqAPIKey    string `json:"-"`
	GroqModel     string `json:"-"`
	GroqMaxTokens int    `json:"-"`
}

func loadDotEnv(path string) error {
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		k, v, ok := strings.Cut(strings.TrimSpace(sc.Text()), "=")
		if !ok || strings.HasPrefix(k, "#") {
			continue
		}
		if _, set := os.LookupEnv(k); !set {
			if err := os.Setenv(k, strings.Trim(v, `"'`)); err != nil {
				return err
			}
		}
	}
	return sc.Err()
}

func Load(path string) (Config, error) {
	c := Config{DatabasePath: "data/aether.db", TokenPath: "data/token.json", PlanIntervalSeconds: 180,
		BlockStatesPath: "data/block_palette.nbt", AllowBreaking: true, AllowBuilding: true, AllowHunting: true, AutoUI: true}
	if err := loadDotEnv(".env"); err != nil {
		return c, err
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return c, fmt.Errorf("baca %s: %w", path, err)
	}
	if err := json.Unmarshal(data, &c); err != nil {
		return c, fmt.Errorf("config tidak valid: %w", err)
	}
	if v := os.Getenv("AETHER_SERVER"); v != "" {
		c.Server = v
	}
	c.GroqAPIKey = os.Getenv("GROQ_API_KEY")
	c.GroqModel = os.Getenv("GROQ_MODEL")
	c.ServerPassword = os.Getenv("AETHER_SERVER_PASSWORD")
	c.GroqMaxTokens = 250
	if v := os.Getenv("GROQ_MAX_TOKENS"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return c, fmt.Errorf("GROQ_MAX_TOKENS tidak valid: %q", v)
		}
		c.GroqMaxTokens = n
	}
	if c.Server == "" {
		return c, errors.New("alamat server kosong (configs/config.json atau AETHER_SERVER)")
	}
	return c, nil
}
