// Памятка, которую ИИ-агент читает перед работой.
export default `# Как делать игры в LoveIDE

LoveIDE — среда для игр на LÖVE 12 (Lua 5.1 с расширениями LuaJIT). Пользователь видит всё, что ты делаешь: правки появляются в редакторе, игра идёт в панели, вызовы записываются в журнал «Агент».

## Порядок работы
1. ide_status — какой проект открыт, что выделил пользователь. Проекта нет — project_create или project_open.
2. file_list, file_read, search, code_symbols — разберись в коде до правок.
3. file_edit для правок, file_write для новых файлов. Ответ сразу покажет ошибки проверки кода; весь проект проверяет problems.
4. game_run — запуск. Вернёт состояние и вывод. Если игра упала, она стоит на ошибке: game_vars покажет переменные в момент падения. Исправь код и снова game_run.
5. game_screenshot — посмотри, как игра выглядит. Не говори «готово», не увидев этого.
6. game_input — поиграй сам: нажми клавиши, щёлкни по кнопкам. game_eval проверит переменные: player.x, #enemies.
7. build — сборка, когда пользователь о ней просит.

Пока игра идёт, сохранённые модули и картинки заменяются на ходу. Файлы main.lua и conf.lua требуют нового game_run.

## Устройство игры
- main.lua обязателен. Главные функции: love.load(), love.update(dt), love.draw(), love.keypressed(key), love.mousepressed(x, y, button), love.touchpressed(id, x, y), love.resize(w, h).
- conf.lua: function love.conf(t) — t.identity (папка сохранений), t.window.title, width, height, resizable, t.version = "12.0".
- Модули: require("src.player") — через точки, без .lua. Модуль возвращает таблицу.
- Движение умножай на dt. Рисуй только в love.draw. Картинки, шрифты и холсты создавай один раз в love.load, а не каждый кадр.
- Объявляй переменные через local. Массивы начинаются с 1. Удаляя из массива в цикле, иди с конца.
- Имена файлов чувствительны к регистру, пути пишутся через /.
- Файлы игра читает через love.filesystem; писать может только в свою папку сохранений.
- Цвета от 0 до 1, а не до 255. Угол в радианах, ось y направлена вниз.

## Чем LÖVE 12 отличается от того, что ты помнишь
Примеры в сети обычно для LÖVE 11 и старше. Не уверен в функции — спроси love_docs: справка сверена с движком, который установлен у пользователя, и предупредит, если функции нет.
- Появились love.graphics.newTexture, readbackTexture, newTextBatch, setStencilMode, love.math.perlinNoise и simplexNoise, love.filesystem.openFile, mountFullPath.
- Часть старых имён ещё работает, но помечена устаревшей: problems подскажет, а love_docs покажет замену.
- Проверить имя прямо в игре: game_eval с кодом love.graphics.newTexture ~= nil.

## Отладка
- breakpoints + debug_step: остановка на строке, шаги, переменные каждой функции стека (frame).
- game_pause с action=step — по одному кадру; game_options speed=0.25 — замедлить время.
- game_profile — почему тормозит. Много draw_calls — собери картинки в SpriteBatch или атлас.
- game_options size="412x915", touch=true, os="Android" — как игра выглядит и управляется на телефоне. После проверки верни: size="", touch=false, os="".

## Картинки и звук
Рисовать можно кодом: love.graphics, холсты, шейдеры, частицы, а звуки синтезировать через love.sound.newSoundData. Готовые файлы принесёт file_move с copy=true или terminal_run. Не бери чужое без разрешения на использование.

## Сборка
build targets: love, linux-x64, linux-arm64, win-x64, win-arm64, macos, android, а также linux-ia32 и win-ia32 (нужен docker). Перед этим project_config: title, version, icon, package, orientation, androidPermissions. Готовое лежит в папке builds. Долгая сборка уходит в фон: жди её через job.

## Правила
- Не удаляй и не переписывай то, о чём не просили. Файлы удаляй только через file_delete: он кладёт их в корзину.
- Пользователь может править код одновременно с тобой. Если file_edit не нашёл текст, перечитай файл.
- Настройки IDE и параметры запуска возвращай как были.
`;
