#!/bin/sh
# Builds web/engine/planner.wasm: the C++ engine compiled to WebAssembly so the
# web page can run it in the browser (used when the site is hosted, e.g. Vercel).
# Needs Zig:  pip install ziglang
mkdir -p web/engine
python3 -m ziglang c++ -target wasm32-wasi -O2 -s -fno-exceptions -mexec-model=reactor -std=c++17 \
  -U_LIBCPP_HAS_FILESYSTEM -D_LIBCPP_HAS_FILESYSTEM=1 -Wno-macro-redefined \
  -o web/engine/planner.wasm backend/wasm_api.cpp
