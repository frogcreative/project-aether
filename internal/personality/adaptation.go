package personality

import (
	"context"
	"strings"
)

func (p *Profile) OnDeath(ctx context.Context) error {
	return p.adjust(ctx, Traits{Caution: 0.05, Curiosity: -0.02})
}

func (p *Profile) OnChat(ctx context.Context) error {
	return p.adjust(ctx, Traits{Sociability: 0.005})
}

func (p *Profile) OnDiscovery(ctx context.Context) error {
	return p.adjust(ctx, Traits{Curiosity: 0.01, Caution: -0.005})
}

// Describe renders traits and the player's style for the system prompt.
func (p *Profile) Describe(playerAvgChars int) string {
	t := p.Traits()
	style := "Balas santai dan ringkas."
	if playerAvgChars > 60 {
		style = "Pemain ini suka pesan panjang; boleh sedikit lebih detail."
	}
	level := func(v float64) string {
		switch {
		case v > 0.66:
			return "tinggi"
		case v < 0.33:
			return "rendah"
		}
		return "sedang"
	}
	return strings.Join([]string{
		"Sifat: rasa ingin tahu " + level(t.Curiosity),
		"keramahan " + level(t.Sociability),
		"kehati-hatian " + level(t.Caution) + ".",
		style,
	}, ", ")
}
