package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/frogcreative/project-aether/internal/ai"
	"github.com/frogcreative/project-aether/internal/bot"
	"github.com/frogcreative/project-aether/internal/config"
	"github.com/frogcreative/project-aether/internal/llm"
	"github.com/frogcreative/project-aether/internal/logx"
	"github.com/frogcreative/project-aether/internal/memory"
	"github.com/frogcreative/project-aether/internal/personality"
	"github.com/frogcreative/project-aether/internal/terminal"
	"github.com/frogcreative/project-aether/internal/world"
)

const version = "0.5.10"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "fatal:", err)
		os.Exit(1)
	}
}

func run() error {
	path := flag.String("config", "configs/config.json", "file konfigurasi")
	flag.Parse()
	cfg, err := config.Load(*path)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	store, err := memory.Open(cfg.DatabasePath)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer store.Close()
	persona, err := personality.Load(ctx, store)
	if err != nil {
		return err
	}

	logger := &logx.Logger{}
	state := world.New()
	brain := &ai.Brain{
		World: state, Memory: store, Persona: persona, Log: logger,
		PlanEvery: time.Duration(cfg.PlanIntervalSeconds) * time.Second,
		Allow:     ai.Permissions{Break: cfg.AllowBreaking, Build: cfg.AllowBuilding, Hunt: cfg.AllowHunting},
	}
	var groq *llm.Groq
	provider := "nonaktif"
	if cfg.GroqAPIKey != "" {
		if groq, err = llm.NewGroq(cfg.GroqAPIKey, cfg.GroqModel, cfg.GroqMaxTokens); err != nil {
			return err
		}
		brain.LLM, provider = groq, "Groq ("+cfg.GroqModel+")"
	}

	states, err := bot.LoadBlockStates(cfg.BlockStatesPath)
	if err != nil {
		logger.Error("persepsi blok nonaktif (lihat README): %v", err)
		states = nil
	}

	manager := &bot.Manager{Server: cfg.Server, TokenPath: cfg.TokenPath, States: states, Brain: brain, World: state, Log: logger}
	manager.UI = bot.UIConfig{
		Auto: cfg.AutoUI, Rules: cfg.UIRules, Password: cfg.ServerPassword,
		Recall: func(key string) string {
			v, err := store.KV(context.Background(), key)
			if err != nil {
				logger.Error("membaca pilihan UI: %v", err)
			}
			return v
		},
		Remember: func(key, button string) error { return store.SetKV(context.Background(), key, button) },
	}
	defer manager.Disconnect()

	fmt.Printf("====================================\nPROJECT AETHER\n\nVersion: %s\nProvider: %s\nServer: %s\nPersonality: Adaptive\n====================================\nKetik /help\n",
		version, provider, cfg.Server)
	if cfg.AutoConnect {
		if err := manager.Connect(ctx); err != nil {
			return err
		}
	}
	cli := &terminal.CLI{Manager: manager, Brain: brain, World: state, Memory: store, Groq: groq, Log: logger}
	if !cli.Run(ctx) {
		<-ctx.Done() // no terminal attached: run until signalled
	}
	return nil
}
