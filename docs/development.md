# Для разработчиков LoveIDE

## Где что лежит
- `main/` — окно, движки, сборка, файлы; `ui/src/` — интерфейс; `bridge/bridge.lua` — отладчик внутри игры
- `main/mcp.js` — протокол и защита MCP; `ui/src/agent.js` — инструменты для ИИ-агентов; `ui/src/agent-guide.js` — памятка для агента;
  команды `input` и `inspect` в `bridge/bridge.lua` — ввод и просмотр переменных внутри игры
- `main/android.js` — каталог разрешений Android, `assets/android.lua` — код внутри игры
- `native/` — встраивание окна игры: `shim.c`, `embed.c` для X11/XWayland, `shim_win.c`, `embed_win.c` для Windows; на macOS окно не встраивается, `shim_mac.c` только запускает мост отладки (через `DYLD_INSERT_LIBRARIES`); `recipes/` — сборка 32-битных движков в docker
- `~/.local/share/loveide`, в Windows `%LOCALAPPDATA%\LoveIDE`, на Mac `~/Library/Application Support/LoveIDE` — движки, инструменты, настройки и **ключ подписи Android** (`keys/`).
  Сохрани копию ключа: без него нельзя выпустить обновление уже установленной игры.
- Готовые игры: папка `builds/` в проекте; настройки сборки: `loveide.json`

## После правок
Интерфейс: `node ui/build.mjs`. Встраивание: `native/build.sh` для Linux и `native/build-win.sh` для Windows и `native/build-mac.sh` для macOS (zig в docker), все на Linux через docker.
Пакеты: `npm run dist:linux`, `npm run dist:win` и `npm run dist:mac` (только на Mac: нужен hdiutil), результат в папке `release/`. Для `.rpm` нужна программа rpmbuild, для `.pacman` — bsdtar.

На GitHub каждый пуш в `main` собирается и проверяется под все системы (`.github/workflows/build.yml`, проверка — `ci/smoke.js`).
Новый релиз: `npm version 1.0.2`, затем `git push --follow-tags`.

Пути внутри IDE всегда через `/`, даже в Windows (`C:/Игры/Моя`): `slash()` из `main/util.js` применяется к каждому пути, который уходит в интерфейс.
