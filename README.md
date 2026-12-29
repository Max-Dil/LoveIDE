# LoveIDE

Среда для игр на LÖVE 12 и новее, для Linux и Windows 10/11 (x64 и ARM64).

[![Сборка](https://github.com/Max-Dil/LoveIDE/actions/workflows/build.yml/badge.svg)](https://github.com/Max-Dil/LoveIDE/actions/workflows/build.yml)

**[Скачать последнюю версию](https://github.com/Max-Dil/LoveIDE/releases/latest)**

- **Windows**: установщик `…-setup-x64.exe` или zip без установки.
- **Linux**: `.AppImage` (сделай файл исполняемым и запусти), `.deb`, `.rpm`, `.pacman` или `.tar.gz`.
- **Из исходников**: `npm install`, `npm run ui`, затем `./loveide [папка проекта]`, в Windows `loveide.cmd [папка проекта]`.

## Клавиши
F5 — играть, Shift+F5 — стоп, Ctrl+F5 — перезапуск, F11 — игра на весь экран, Shift+Esc — вернуться в IDE,
F6 — пауза, F7 — следующий кадр, Ctrl+P — найти файл или команду. Полный список: Настройки → Клавиши.

Правка: тянуть с зажатым колёсиком — столбец, Ctrl+Shift+L — все вхождения, Ctrl+D — следующее вхождение,
Ctrl+Alt+↑/↓ — ещё курсор, Ctrl+H — замена, Ctrl+Shift+H — замена во всём проекте, Ctrl+. — исправить ошибку.
Проверка кода: Настройки → Lua (версия Lua, важность проверок, библиотеки).

## ИИ-агенты (MCP)
Настройки → «ИИ-агенты» → «Разрешить ИИ-агентам работать в IDE». По умолчанию выключено. Там же готовая команда или
текст настроек для Claude Code, Codex, Cursor, VS Code и Gemini CLI. Агент получает 45 инструментов: проекты, файлы, поиск,
проверка кода, справка по LÖVE, запуск игры, снимок экрана, клавиши и мышь, отладчик, профайлер, сборка, движки, терминал.

Сервер слушает только 127.0.0.1 и требует ключ (`mcp.json` в папке данных). Агент с ключом может выполнять любые команды,
поэтому подключай только тех, кому доверяешь. Всё, что он делает, видно внизу во вкладке «Агент».

Протокол и защита — `main/mcp.js`, инструменты — `ui/src/agent.js`, памятка для агента — `ui/src/agent-guide.js`,
ввод и просмотр переменных внутри игры — команды `input` и `inspect` в `bridge/bridge.lua`.

## Где что лежит
- `main/` — окно, движки, сборка, файлы; `ui/src/` — интерфейс; `bridge/bridge.lua` — отладчик внутри игры
- `native/` — встраивание окна игры: `shim.c`, `embed.c` для X11/XWayland, `shim_win.c`, `embed_win.c` для Windows; `recipes/` — сборка 32-битных движков в docker
- `~/.local/share/loveide`, в Windows `%LOCALAPPDATA%\LoveIDE` — движки, инструменты, настройки и **ключ подписи Android** (`keys/`).
  Сохрани копию ключа: без него нельзя выпустить обновление уже установленной игры.
- Готовые игры: папка `builds/` в проекте; настройки сборки: `loveide.json`

## После правок
Интерфейс: `node ui/build.mjs`. Встраивание: `native/build.sh` для Linux и `native/build-win.sh` для Windows, оба на Linux через docker.
Пакеты: `npm run dist:linux` и `npm run dist:win`, результат в папке `release/`. Для `.rpm` нужна программа rpmbuild, для `.pacman` — bsdtar.

На GitHub каждый пуш в `main` собирается и проверяется под все системы (`.github/workflows/build.yml`, проверка — `ci/smoke.js`).
Новый релиз: `npm version 1.0.1`, затем `git push --follow-tags`.

Пути внутри IDE всегда через `/`, даже в Windows (`C:/Игры/Моя`): `slash()` из `main/util.js` применяется к каждому пути, который уходит в интерфейс.

## Разрешения Android

«Сборка игры» → «Настроить разрешения». Важные разрешения (файлы, камера, микрофон…) игрок подтверждает сам: игра спросит при первом запуске или когда попросит код. В `.apk` для этого есть функции:

```lua
if love.system.requestPermission then              -- на компьютере их нет
    love.system.requestPermission("files")
end
function love.permission(name, granted)            -- ответ игрока
    if name == "files" and granted then
        love.filesystem.mountFullPath("/storage/emulated/0", "sd", "readwrite")
        print(love.filesystem.getDirectoryItems("sd")[1])
    end
end
love.system.hasPermission("files")                 -- true, если доступ есть
```

Каталог разрешений — `main/android.js`, код внутри игры — `assets/android.lua`.

## Лицензия
MIT, текст в файле [LICENSE](LICENSE).
