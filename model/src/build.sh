#!/bin/sh
# Builds model/nn.wasm: 128-bit SIMD, no libc, no imports. Needs clang and wasm-ld (made with version 18).
set -e
cd "$(dirname "$0")"
FLAGS="--target=wasm32 -O3 -std=c11 -Wall -Wextra -nostdlib -fno-builtin -ffp-contract=off -msimd128 -mbulk-memory
  -Wl,--no-entry -Wl,--strip-all -Wl,--stack-first -Wl,-z,stack-size=65536"
clang $FLAGS -o ../nn.wasm nn.c
ls -l ../nn.wasm
