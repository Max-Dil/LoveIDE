#!/bin/sh
# Собрать помощника для macOS (Intel и Apple Silicon). Работает на Linux, нужен docker: ./native/build-mac.sh
# zig умеет собирать программы для macOS сам, Mac для этого не нужен; arm64-библиотеку он подписывает «своей» подписью.
set -e
cd "$(dirname "$0")"
docker run --rm -i -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/n" -w /n python:3.12-slim sh -ec '
pip install -q --no-cache-dir --target /tmp/z ziglang==0.14.1 >/dev/null 2>&1
for p in aarch64:mac-arm64 x86_64:mac-x64; do
  out=bin/${p#*:}; mkdir -p $out
  PYTHONPATH=/tmp/z python3 -m ziglang cc -target ${p%%:*}-macos.12.0.0 -O2 -Wall -Wextra -shared -undefined dynamic_lookup -o $out/shim.dylib shim_mac.c
done'
