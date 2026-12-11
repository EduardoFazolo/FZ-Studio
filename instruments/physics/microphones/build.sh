#!/bin/sh
# Compiles the Rust microphone physics crate to mics.wasm (for Node and browser fz lab).
# Needs Rust with wasm32-unknown-unknown:  rustup target add wasm32-unknown-unknown
set -e
cd "$(dirname "$0")/rust"
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/fz_microphones.wasm ../mics.wasm
ls -lh ../mics.wasm
