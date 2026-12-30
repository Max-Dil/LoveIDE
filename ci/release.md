Среда разработки игр на LÖVE 12 для Linux, Windows 10/11 и macOS 12+.

| Система | Обычный компьютер (x64) | ARM64 |
| --- | --- | --- |
| Windows, установщик | `setup-x64.exe` | `setup-arm64.exe` |
| Windows, без установки | `win-x64.zip` | `win-arm64.zip` |
| macOS | `mac-x64.dmg` | `mac-arm64.dmg` |
| Любой Linux | `linux-x86_64.AppImage` | `linux-arm64.AppImage` |
| Debian, Ubuntu, Mint | `linux-amd64.deb` | `linux-arm64.deb` |
| Fedora, openSUSE | `linux-x86_64.rpm` | `linux-aarch64.rpm` |
| Arch, CachyOS, Manjaro | `linux-x64.pacman` | `linux-aarch64.pacman` |
| Архив | `linux-x64.tar.gz` | `linux-arm64.tar.gz` |

Файл `.AppImage` перед запуском нужно сделать исполняемым. Установщики не подписаны, поэтому Windows может показать предупреждение: «Подробнее» → «Выполнить в любом случае». Программа для Mac не подписана: при первом запуске открой её правым щелчком → «Открыть» или выполни `xattr -cr /Applications/LoveIDE.app`. Контрольные суммы лежат в `SHA256SUMS.txt`.
