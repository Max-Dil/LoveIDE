#!/bin/sh
# Собрать помощников для Windows (x64 и ARM64). Работает на Linux, нужен docker: ./native/build-win.sh
set -e
cd "$(dirname "$0")"
docker run --rm -i -u "$(id -u):$(id -g)" -v "$PWD:/n" -w /n mstorsjo/llvm-mingw:latest sh -ec '
for p in x86_64:win-x64 aarch64:win-arm64; do
  cc=${p%%:*}-w64-mingw32-clang; out=bin/${p#*:}; mkdir -p $out
  $cc -O2 -Wall -Wextra -s -shared -o $out/loveide_shim.dll shim_win.c -luser32
  $cc -O2 -Wall -Wextra -s -municode -mwindows -o $out/embed.exe embed_win.c -luser32 -lgdi32
done'
