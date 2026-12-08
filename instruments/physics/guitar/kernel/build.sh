#!/bin/sh
# Compiles the physics kernel (kernel.rs) to kernel.wasm, next to it.
# Needs Rust with the WebAssembly target:  rustup target add wasm32-unknown-unknown
# A prebuilt kernel.wasm is committed, so this is only needed after changing kernel.rs.
set -e
cd "$(dirname "$0")"
rustc --target wasm32-unknown-unknown --edition 2021 \
  -C opt-level=3 -C target-feature=+simd128 -C panic=abort \
  --crate-type cdylib -C link-arg=-zstack-size=65536 \
  kernel.rs -o kernel.wasm
ls -l kernel.wasm
