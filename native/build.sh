#!/bin/sh
# Собрать помощников для Linux (x64 и ARM64). Нужен docker: ./native/build.sh
# Старая система в контейнере нужна затем, чтобы IDE запускалась и на старых дистрибутивах.
set -e
cd "$(dirname "$0")/.."
docker build -q -t loveide-native - <<'D' >/dev/null
FROM ubuntu:20.04
RUN sed -i 's/^deb /deb [arch=amd64] /' /etc/apt/sources.list && for s in focal focal-updates; do echo "deb [arch=arm64] http://ports.ubuntu.com/ubuntu-ports $s main universe" >> /etc/apt/sources.list; done \
 && dpkg --add-architecture arm64 && apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends curl ca-certificates g++-10 g++-10-aarch64-linux-gnu libx11-dev libx11-dev:arm64 \
 && mkdir /node && curl -fsSL https://nodejs.org/dist/v22.20.0/node-v22.20.0-headers.tar.gz | tar xz -C /node --strip-components=1
D
docker run --rm -i -u "$(id -u):$(id -g)" -v "$PWD:/w" -w /w loveide-native sh -ec '
for p in x86_64:linux-x64 aarch64:linux-arm64; do
  t=${p%%:*}-linux-gnu; out=native/bin/${p#*:}; mkdir -p $out; pty=node_modules/node-pty
  $t-gcc-10 -O2 -Wall -Wextra -s -fPIC -shared -o $out/shim.so native/shim.c -ldl -lpthread
  $t-gcc-10 -O2 -Wall -Wextra -s -o $out/embed native/embed.c -lX11
  $t-g++-10 -std=gnu++20 -O2 -s -fPIC -shared -static-libstdc++ -static-libgcc -DNAPI_CPP_EXCEPTIONS -DBUILDING_NODE_EXTENSION -DNODE_GYP_MODULE_NAME=pty \
    -I/node/include/node -Inode_modules/node-addon-api -o $out/pty.node $pty/src/unix/pty.cc -lutil -lpthread
done'
