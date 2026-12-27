#!/usr/bin/env bash
# Pasang Go (jika belum ada), ambil dependency, format, vet, test, build.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/go/bin:$PATH"
if ! command -v go >/dev/null; then
  command -v curl >/dev/null || { echo "Pasang curl dulu: sudo apt install curl"; exit 1; }
  version=$(curl -fsSL 'https://go.dev/VERSION?m=text' | head -n1)
  arch=$(dpkg --print-architecture)
  mkdir -p "$HOME/.local"
  curl -fsSL "https://go.dev/dl/${version}.linux-${arch}.tar.gz" | tar -C "$HOME/.local" -xz
fi
go version
go mod tidy
gofmt -l -w cmd internal
go vet ./...
go test ./...
CGO_ENABLED=0 go build -trimpath -o aether ./cmd/aether
[ -f data/block_palette.nbt ] ||
  echo "PERHATIAN: data/block_palette.nbt belum ada; tanpa itu bot tidak bisa melihat blok (lihat README)."
echo "Selesai. Isi .env lalu jalankan ./aether"
