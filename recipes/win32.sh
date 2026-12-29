#!/bin/bash
# Собирает LÖVE 12 для 32-битной Windows через MinGW: официальных таких сборок нет.
# Запускается внутри debian:trixie-slim (см. build.py runtimes win32).
# Результат: /out/love — раскладка как в официальном love-12.0-win64.zip.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends git ca-certificates cmake ninja-build python3 pkg-config \
    gcc g++ gcc-multilib make g++-mingw-w64-i686-posix gcc-mingw-w64-i686-posix >/dev/null

cd /work
git clone -q https://github.com/love2d/megasource
git -C megasource checkout -q "$MEGASOURCE_COMMIT"
git clone -q https://github.com/love2d/love megasource/libs/love
git -C megasource/libs/love checkout -q "$LOVE_COMMIT"
# megasource глушит предупреждения ключом MSVC, GCC его не знает
sed -i 's/set(NEW_FLAGS -W0)/set(NEW_FLAGS -w)/' megasource/CMakeLists.txt

# на Linux регистр имён важен, а LÖVE подключает <Windows.h> и подобные
INC=/usr/i686-w64-mingw32/include
for h in Windows.h Shlobj.h ShlObj.h VersionHelpers.h ShellAPI.h Dwmapi.h WinInet.h Knownfolders.h KnownFolders.h; do
    low="$(echo "$h" | tr A-Z a-z)"
    [ -e "$INC/$h" ] || ln -s "$low" "$INC/$h"
done

LJ=/work/megasource/libs/LuaJIT/src
make -C "$LJ" HOST_CC="gcc -m32" CROSS=i686-w64-mingw32- CC=gcc-posix TARGET_SYS=Windows BUILDMODE=dynamic TARGET_SHLDFLAGS=-static-libgcc amalg -j"$(nproc)"

STATIC="-static -static-libgcc -static-libstdc++"
cmake -G Ninja -S megasource -B build -DCMAKE_TOOLCHAIN_FILE=/recipes/mingw32.cmake \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
    -DCMAKE_C_FLAGS="-msse2 -mfpmath=sse -mstackrealign" -DCMAKE_CXX_FLAGS="-msse2 -mfpmath=sse -mstackrealign" \
    -DCMAKE_SHARED_LINKER_FLAGS="$STATIC" -DCMAKE_EXE_LINKER_FLAGS="$STATIC" \
    -DMEGA_LUAJIT_LIB="$LJ/lua51.dll" -DMEGA_LUAJIT_INCLUDE="$LJ" \
    -DCMAKE_PROJECT_megasource_INCLUDE=/recipes/mingw_fixes.cmake
cmake --build build --target love lovec

OUT=/out/love; rm -rf "$OUT"; mkdir -p "$OUT"
cp build/love/love.exe build/love/lovec.exe build/love/libliblove.dll build/SDL3/SDL3.dll build/openal-soft/OpenAL32.dll "$LJ/lua51.dll" "$OUT/"
i686-w64-mingw32-strip "$OUT"/*.exe "$OUT"/*.dll
cp megasource/libs/love/license.txt "$OUT/"
# все нужные DLL либо лежат рядом, либо есть в самой Windows
for f in "$OUT"/*.exe "$OUT"/*.dll; do
    if i686-w64-mingw32-objdump -p "$f" | grep -iE "DLL Name: (libgcc|libstdc|libwinpthread|libssp)"; then
        echo "$f тянет библиотеки MinGW" >&2; exit 1
    fi
done
chown -R "$OWNER" "$OUT"
