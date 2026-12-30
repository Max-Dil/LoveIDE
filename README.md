<div align="center">

<img src="assets/logo.png" width="112" alt="Логотип LoveIDE">

# LoveIDE

**Среда разработки игр на [LÖVE](https://love2d.org) 12: код, запуск, отладка и сборка в одном окне.**

[![Сборка](https://github.com/Max-Dil/LoveIDE/actions/workflows/build.yml/badge.svg)](https://github.com/Max-Dil/LoveIDE/actions/workflows/build.yml)
[![Версия](https://img.shields.io/github/v/release/Max-Dil/LoveIDE?label=%D0%B2%D0%B5%D1%80%D1%81%D0%B8%D1%8F&color=ff5ca8)](https://github.com/Max-Dil/LoveIDE/releases/latest)
[![Лицензия MIT](https://img.shields.io/badge/%D0%BB%D0%B8%D1%86%D0%B5%D0%BD%D0%B7%D0%B8%D1%8F-MIT-3dc2ff)](LICENSE)

[**Скачать**](https://github.com/Max-Dil/LoveIDE/releases/latest) · [Возможности](#возможности) · [Быстрый старт](#быстрый-старт) · [ИИ-агенты](#ии-агенты) · [Разработчикам](docs/development.md)

</div>

![LoveIDE: слева код, справа запущенная игра](docs/images/ide.png)

Игра работает прямо внутри IDE, рядом с кодом. Сохраняешь файл — и правка сразу в игре, без перезапуска.
Движок LÖVE IDE скачает сама, ставить его отдельно не нужно. Работает на Linux, Windows 10/11 и macOS 12+, на x64 и ARM64 (Intel и Apple Silicon). На Mac игра открывается в своём окне рядом с IDE: встроить окно в IDE там нечем, остальное работает так же.

## Возможности

- **Редактор.** Подсказки и описания функций LÖVE, поиск ошибок, переход к определению, переименование и замена по всему проекту, несколько курсоров.
- **Игра рядом с кодом.** Горячая замена модулей и картинок, пауза, покадровый режим, изменение скорости, FPS, память и число draw-вызовов.
- **Отладчик.** Точки останова, в том числе с условием, шаги, стек вызовов, переменные и консоль Lua в запущенной игре.
- **Профайлер.** Показывает, какие функции съедают время кадра.
- **Сборка.** Linux, Windows, macOS, Android и `.love` с твоим именем и иконкой.
- **ИИ-агенты.** Claude Code, Codex, Cursor и другие могут работать прямо в IDE через MCP.
- **И ещё:** встроенный терминал, четыре шаблона игр, три темы оформления.

### Отладчик
Поставь точку слева от номера строки, и игра остановится на ней. Видны все переменные, а код можно пройти по шагам.

![Отладчик: игра стоит на строке, слева стек вызовов и переменные](docs/images/debug.png)

### Сборка под все системы
Отметь нужные системы и нажми «Собрать». Готовые файлы появятся в папке `builds/` проекта.

![Сборка игры: список систем слева, справа шейдер в запущенной игре](docs/images/build.png)

| Система | Что получится |
| --- | --- |
| Linux x86_64, ARM64, 32 бита | `.AppImage` |
| Windows x64, ARM64, 32 бита | `.zip` с `.exe` |
| macOS, Intel и Apple Silicon | `.zip` с `.app` |
| Android | `.apk` |
| Любая, где есть LÖVE | `.love` |

> [!IMPORTANT]
> Сохрани копию ключа подписи Android: папка `keys/` в `~/.local/share/loveide`, в Windows — в `%LOCALAPPDATA%\LoveIDE`.
> Без него нельзя выпустить обновление уже установленной игры.

## Установка

Файлы лежат на [странице последней версии](https://github.com/Max-Dil/LoveIDE/releases/latest). Для ARM64 бери файлы с `arm64` или `aarch64` в имени.

| Система | Файл | Как поставить |
| --- | --- | --- |
| Windows 10/11 | `setup-x64.exe` | Запустить |
| Windows, без установки | `win-x64.zip` | Распаковать и открыть `LoveIDE.exe` |
| macOS | `mac-arm64.dmg` (Apple Silicon) или `mac-x64.dmg` (Intel) | Открыть и перетащить LoveIDE в «Программы» |
| Любой Linux | `.AppImage` | `chmod +x LoveIDE-*.AppImage` и запустить |
| Debian, Ubuntu, Mint | `.deb` | `sudo apt install ./LoveIDE-*.deb` |
| Fedora | `.rpm` | `sudo dnf install ./LoveIDE-*.rpm` |
| Arch, CachyOS, Manjaro | `.pacman` | `sudo pacman -U LoveIDE-*.pacman` |

Установщики не подписаны, поэтому Windows может показать предупреждение: «Подробнее» → «Выполнить в любом случае». На Mac при первом запуске скажет, что программу нельзя проверить: открой её через правый щелчок → «Открыть» или выполни `xattr -cr /Applications/LoveIDE.app`. Сборка `.AppImage` для Linux на Mac делается без docker, а вот Linux 32 бита и Windows 32 бита по-прежнему требуют docker.

<details>
<summary>Запуск из исходников</summary>

Нужны Node.js и git.

```sh
git clone https://github.com/Max-Dil/LoveIDE.git
cd LoveIDE
npm install
npm run ui
./loveide          # в Windows: loveide.cmd; на Mac то же, что в Linux
```

</details>

## Быстрый старт

1. Открой LoveIDE и согласись скачать движок.
2. Создай игру из шаблона: «Платформер», «Вид сверху», «Шейдер» или «С нуля».
3. Нажми **F5** и меняй код, пока игра идёт.

| Клавиши | Действие |
| --- | --- |
| F5 / Shift+F5 / Ctrl+F5 | Играть / стоп / перезапуск |
| F6 / F7 | Пауза / следующий кадр |
| F11 / Shift+Esc | Игра на весь экран / вернуться в IDE |
| Ctrl+P | Найти файл или команду |
| Ctrl+D / Ctrl+Shift+L | Выделить следующее вхождение / все |
| Ctrl+Shift+H | Замена во всём проекте |
| Ctrl+. | Исправить ошибку |

Полный список: Настройки → Клавиши.

## ИИ-агенты

Агент работает в той же IDE, что и ты: пишет код, запускает игру, видит её экран, нажимает клавиши, отлаживает и собирает.
Всё, что он делает, видно во вкладке «Агент».

![Вкладка «Агент» со списком действий ИИ-агента](docs/images/agent.png)

1. Включи **Настройки → ИИ-агенты → «Разрешить ИИ-агентам работать в IDE»**. По умолчанию это выключено.
2. Там же скопируй готовую команду или настройки для Claude Code, Codex, Cursor, VS Code, Gemini CLI или другого клиента MCP.

> [!WARNING]
> Сервер доступен только с этого компьютера и только по ключу, но агент с ключом может выполнять любые команды.
> Подключай только тех, кому доверяешь.

## Разрешения Android

Выбери их в «Сборка игры» → «Настроить разрешения». Доступ к файлам, камере, микрофону и другому важному игрок подтверждает сам:
при первом запуске или когда попросит код.

<details>
<summary>Как спросить разрешение из кода</summary>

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

</details>

## Участие в проекте

Нашлась ошибка или есть идея — [напиши в Issues](https://github.com/Max-Dil/LoveIDE/issues). Как устроен код и как собрать IDE: [docs/development.md](docs/development.md).

## Лицензия

[MIT](LICENSE). LoveIDE — самостоятельный проект, не связанный с командой LÖVE.
