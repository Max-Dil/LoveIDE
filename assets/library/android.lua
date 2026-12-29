---@meta
-- Подсказки для функций, которые LoveIDE добавляет в .apk. На компьютере их нет: проверяй `if love.system.requestPermission then`.

---@alias love.AndroidPermission
---| "files" # Все файлы телефона
---| "photos" # Фото
---| "videos" # Видео
---| "music" # Музыка
---| "microphone" # Микрофон
---| "camera" # Камера
---| "location" # Местоположение
---| "notifications" # Уведомления
---| "bluetooth" # Bluetooth
---| "nearby" # Устройства Wi-Fi рядом
---| "activity" # Шаги и движение
---| "contacts" # Контакты
---| "calendar" # Календарь
---| string

---Есть ли у игры разрешение Android. Есть только в .apk, собранном в LoveIDE.
---@param name love.AndroidPermission
---@return boolean granted
function love.system.hasPermission(name) end

---Спросить игрока о разрешениях Android. Ответ приходит в love.permission(name, granted). Есть только в .apk, собранном в LoveIDE.
---@param ... love.AndroidPermission
---@return boolean granted Уже разрешено
function love.system.requestPermission(...) end

---Игрок ответил на вопрос о разрешении Android.
---@type fun(name: string, granted: boolean)
love.permission = nil
