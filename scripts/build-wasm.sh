#!/usr/bin/env bash
# Builds the Rust engine and copies it to where Vite serves static files.
set -euo pipefail
cd "$(dirname "$0")/../engine"
# Homebrew's rustup does not put cargo on PATH; its proxies sit beside rustup.
if ! command -v cargo >/dev/null; then
  PATH="$(dirname "$(readlink -f "$(command -v rustup)")"):$PATH"
  export PATH
fi
if [ "${1:-build}" = "test" ]; then
  exec cargo test --release
fi
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/muzikify_engine.wasm ../public/engine.wasm
