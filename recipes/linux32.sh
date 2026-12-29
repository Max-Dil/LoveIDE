#!/bin/bash
# Собирает LÖVE 12 для 32-битного Linux (i686): официальных таких сборок нет.
# Запускается внутри i386/debian:bookworm-slim (см. build.py runtimes linux32).
# Результат: /out/AppDir — та же раскладка, что в официальном AppImage.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
    build-essential git ca-certificates curl cmake autoconf automake libtool pkg-config patchelf file python3 util-linux \
    libasound2-dev libpulse-dev libjack-dev libpipewire-0.3-dev \
    libx11-dev libxext-dev libxrandr-dev libxcursor-dev libxfixes-dev libxi-dev libxinerama-dev \
    libxxf86vm-dev libxss-dev libxtst-dev libxkbcommon-dev libwayland-dev wayland-protocols libdecor-0-dev \
    libgl1-mesa-dev libgles2-mesa-dev libegl1-mesa-dev libdrm-dev libgbm-dev \
    libdbus-1-dev libudev-dev libibus-1.0-dev libcurl4-openssl-dev >/dev/null

cd /work
git clone -q https://github.com/love2d/love-appimage-source src
cd src
git checkout -q "$APPIMAGE_SOURCE_COMMIT"
git clone -q https://github.com/love2d/love "love2d-$LOVE_COMMIT"
git -C "love2d-$LOVE_COMMIT" checkout -q "$LOVE_COMMIT"
# та же LuaJIT, что в официальном x86_64 AppImage
git clone -q -b v2.1 https://github.com/LuaJIT/LuaJIT LuaJIT-v2.1
git -C LuaJIT-v2.1 checkout -q "$(git -C LuaJIT-v2.1 log --format='%H %ct' | awk -v t="$LUAJIT_TIME" '$2==t{print $1; exit}')"

# appimagetool здесь не нужен: образ пакует build.py
printf '#!/bin/sh\n' > appimagetool; chmod +x appimagetool

export CFLAGS="-O2 -msse2 -mfpmath=sse" CXXFLAGS="-O2 -msse2 -mfpmath=sse"
# setarch: в контейнере uname говорит x86_64, configure принял бы это за чистую монету
setarch i686 make SYSTEM_CMAKE=1 LOVE_BRANCH="$LOVE_COMMIT" appimage-prepare
file installdir2/bin/love installdir2/lib/*
rm -rf /out/AppDir
if [ -n "${IMAGE:-}" ]; then
    # LoveIDE на Windows: ссылки и права на её диске не сохранить, поэтому отдаём одним образом
    apt-get install -y -qq --no-install-recommends squashfs-tools >/dev/null
    mkdir /out/AppDir
    mksquashfs installdir2 "/out/AppDir/$IMAGE" -comp zstd -root-owned -noappend -no-progress -quiet
    exit 0
fi
cp -r installdir2 /out/AppDir
ln -sf love.png /out/AppDir/.DirIcon
chown -R "$OWNER" /out/AppDir
