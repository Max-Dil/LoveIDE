-- Разрешения Android для игры. Модуль LoveIDE, попадает только в .apk.
--   love.system.hasPermission("files")      есть ли доступ
--   love.system.requestPermission("files")  спросить игрока; ответ придёт в love.permission(name, granted)
-- Подходят короткие имена (files, camera, microphone…) и полные (android.permission.CAMERA).
local ok, ffi = pcall(require, "ffi")
if not ok or love.system.getOS() ~= "Android" then return end
-- свои имена, чтобы не мешать ffi.cdef в самой игре
ffi.cdef [[
typedef union { uint8_t z; int32_t i; int64_t j; void *l; } loveide_jvalue;
void *loveide_env(void) __asm__("SDL_GetAndroidJNIEnv");
void *loveide_activity(void) __asm__("SDL_GetAndroidActivity");
int loveide_sdk(void) __asm__("SDL_GetAndroidSDKVersion");
bool loveide_ask(const char *name, void *callback, void *data) __asm__("SDL_RequestAndroidPermission");
char *loveide_copy(char *to, const char *from) __asm__("strcpy");
]]
local found, sdl = pcall(ffi.load, "SDL3")
if not found then return end
local SDK = sdl.loveide_sdk()

---------------------------------------------------------------- вызовы Java
local env
local types = {}
local function fn(i, t)
    types[t] = types[t] or ffi.typeof(t)
    return ffi.cast(types[t], ffi.cast("void ***", env)[0][i])
end
local function guard(v)
    if fn(228, "uint8_t(*)(void*)")(env) ~= 0 then
        fn(17, "void(*)(void*)")(env)
        error("Java exception", 0)
    end
    return v
end
local function str(s) return guard(fn(167, "void*(*)(void*,const char*)")(env, s)) end
local function class(n) return guard(fn(6, "void*(*)(void*,const char*)")(env, n)) end
local function values(...)
    local n = select("#", ...)
    local a = ffi.new("loveide_jvalue[?]", math.max(n, 1))
    for i = 1, n do
        local v = select(i, ...)
        if type(v) == "number" then a[i - 1].i = v else a[i - 1].l = v end
    end
    return a
end
-- номера функций в таблице JNI: обычный вызов, вызов статического метода
local CALL = {
    object = { 36, 116, "void*(*)(void*,void*,void*,loveide_jvalue*)" }, bool = { 39, 119, "uint8_t(*)(void*,void*,void*,loveide_jvalue*)" },
    int = { 51, 131, "int32_t(*)(void*,void*,void*,loveide_jvalue*)" }, void = { 63, 143, "void(*)(void*,void*,void*,loveide_jvalue*)" },
}
local function call(kind, obj, name, sig, ...)
    local c = guard(fn(31, "void*(*)(void*,void*)")(env, obj))
    local m = guard(fn(33, "void*(*)(void*,void*,const char*,const char*)")(env, c, name, sig))
    return guard(fn(CALL[kind][1], CALL[kind][3])(env, obj, m, values(...)))
end
local function static(kind, c, name, sig, ...)
    c = class(c)
    local m = guard(fn(113, "void*(*)(void*,void*,const char*,const char*)")(env, c, name, sig))
    return guard(fn(CALL[kind][2], CALL[kind][3])(env, c, m, values(...)))
end
local function java(f)
    env = sdl.loveide_env()
    if env == nil or fn(19, "int32_t(*)(void*,int32_t)")(env, 64) ~= 0 then return nil end
    local done, r = pcall(function() return f(sdl.loveide_activity()) end)
    fn(17, "void(*)(void*)")(env)
    fn(20, "void*(*)(void*,void*)")(env, nil)
    if not done then print("Android: " .. tostring(r)) return nil end
    return r
end

---------------------------------------------------------------- что уже разрешено
local P = "android.permission."
-- с какой и по какую версию Android разрешение существует
local SINCE = { READ_MEDIA_IMAGES = 33, READ_MEDIA_VIDEO = 33, READ_MEDIA_AUDIO = 33, READ_MEDIA_VISUAL_USER_SELECTED = 34, POST_NOTIFICATIONS = 33, NEARBY_WIFI_DEVICES = 33,
    BLUETOOTH_SCAN = 31, BLUETOOTH_CONNECT = 31, BLUETOOTH_ADVERTISE = 31, UWB_RANGING = 31, RANGING = 36, ACTIVITY_RECOGNITION = 29, ACCESS_MEDIA_LOCATION = 29, ACCESS_BACKGROUND_LOCATION = 29 }
local UNTIL = { READ_EXTERNAL_STORAGE = 32, WRITE_EXTERNAL_STORAGE = 29 }
-- игрок вправе дать меньше: только выбранные снимки, только примерное место
local LESS = { [P .. "READ_MEDIA_IMAGES"] = P .. "READ_MEDIA_VISUAL_USER_SELECTED", [P .. "READ_MEDIA_VIDEO"] = P .. "READ_MEDIA_VISUAL_USER_SELECTED",
    [P .. "ACCESS_FINE_LOCATION"] = P .. "ACCESS_COARSE_LOCATION" }

local function exists(p)
    local n = p:match("^android%.permission%.(.+)$")
    return SDK >= (SINCE[n] or 0) and SDK <= (UNTIL[n] or 999)
end
local function granted(p)
    return java(function(act) return call("int", act, "checkSelfPermission", "(Ljava/lang/String;)I", str(p)) end) == 0
end
local function find(name)
    local g = C.groups[name]
    if g then return g, g.settings and SDK >= 30 end
    name = name:find(".", 1, true) and name or P .. name
    return { name }, name == P .. "MANAGE_EXTERNAL_STORAGE" and SDK >= 30
end
local function has(name)
    local list, settings = find(name)
    if settings then
        return java(function() return static("bool", "android/os/Environment", "isExternalStorageManager", "()Z") end) == 1
    end
    for _, p in ipairs(list) do
        local part = C.groups[name] and p == P .. "READ_MEDIA_VISUAL_USER_SELECTED"
        if not part and exists(p) and not granted(p) and not (C.groups[name] and LESS[p] and granted(LESS[p])) then return false end
    end
    return true
end

---------------------------------------------------------------- вопросы игроку
local queue, now = {}, nil
-- Ответил ли игрок, прямо узнать нельзя: LÖVE эти ответы никуда не передаёт. Поэтому следом отправляется пробный запрос
-- на несуществующее разрешение. Пока вопрос на экране, он пропадает; ответ на него значит, что игрок уже решил.
-- Обработчик — strcpy: его вызывает другой поток, поэтому функция Lua тут не подходит.
local probe = ffi.new("char[64]")
local function try()
    probe[0] = 0
    sdl.loveide_ask("loveide.none", ffi.cast("void *", ffi.C.loveide_copy), probe)
end
local FILE, starting = ".permissions", {}
local function answer(name)
    if starting[name] then
        starting[name] = nil
        love.filesystem.append(FILE, name .. "\n")
    end
    rawset(love.handlers, "permission", function(n, yes) if love.permission then return love.permission(n, yes) end end)
    love.event.push("permission", name, has(name))
end
local function begin(q)
    if q.settings then
        java(function(act)
            local uri = static("object", "android/net/Uri", "parse", "(Ljava/lang/String;)Landroid/net/Uri;",
                str("package:" .. ffi.string(fn(169, "const char*(*)(void*,void*,void*)")(env, call("object", act, "getPackageName", "()Ljava/lang/String;"), nil))))
            local c = class("android/content/Intent")
            local new = guard(fn(33, "void*(*)(void*,void*,const char*,const char*)")(env, c, "<init>", "(Ljava/lang/String;Landroid/net/Uri;)V"))
            local intent = guard(fn(30, "void*(*)(void*,void*,void*,loveide_jvalue*)")(env, c, new, values(str("android.settings.MANAGE_APP_ALL_FILES_ACCESS_PERMISSION"), uri)))
            call("void", act, "startActivity", "(Landroid/content/Intent;)V", intent)
        end)
    else
        java(function(act)
            local a = guard(fn(172, "void*(*)(void*,int32_t,void*,void*)")(env, #q.list, class("java/lang/String"), nil))
            for i, p in ipairs(q.list) do fn(174, "void(*)(void*,void*,int32_t,void*)")(env, a, i - 1, str(p)) guard() end
            call("void", act, "requestPermissions", "([Ljava/lang/String;I)V", a, 20132)
        end)
    end
    q.time, q.away = love.timer.getTime() + (q.settings and 10 or 1), false
    probe[0] = 0
end
local function step()
    local time, focus = love.timer.getTime(), love.window.hasFocus()
    if now then
        local done
        if not focus then now.away, now.time = true, time + .2      -- фокус у вопроса или у настроек
        elseif now.settings then done = now.away or time > now.time
        elseif probe[0] ~= 0 then done = true
        elseif time > now.time then try() now.time = time + 1 end
        if done then
            local q = now
            now = nil
            for _, n in ipairs(q.names) do answer(n) end
        end
    elseif queue[1] and focus then
        now = table.remove(queue, 1)
        begin(now)
    end
end
local pump = love.event.pump
function love.event.pump(...)
    if now or queue[1] then step() end
    return pump(...)
end

local function request(names)
    local q = { names = {}, list = {} }
    for _, name in ipairs(names) do
        local list, settings = find(name)
        if has(name) then answer(name)
        elseif settings then queue[#queue + 1] = { names = { name }, settings = true }
        else
            q.names[#q.names + 1] = name
            for _, p in ipairs(list) do if exists(p) and not granted(p) then q.list[#q.list + 1] = p end end
        end
    end
    if #q.names > 0 then table.insert(queue, 1, q) end
end

function love.system.hasPermission(name) return has(name) end
function love.system.requestPermission(...)
    request({ ... })
    for _, n in ipairs({ ... }) do if not has(n) then return false end end
    return true
end

---------------------------------------------------------------- при запуске
-- без этой блокировки Android прячет от игры широковещательные пакеты, по ним игры находят друг друга в домашней сети
if C.lan then
    java(function(act)
        local wifi = call("object", act, "getSystemService", "(Ljava/lang/String;)Ljava/lang/Object;", str("wifi"))
        if wifi == nil then return end
        local lock = call("object", wifi, "createMulticastLock", "(Ljava/lang/String;)Landroid/net/wifi/WifiManager$MulticastLock;", str("love"))
        call("void", lock, "acquire", "()V")
        fn(21, "void*(*)(void*,void*)")(env, lock)
    end)
end
-- о каждом разрешении спрашиваем при запуске один раз: отказ игрока не повод надоедать
if #C.start > 0 then
    local new, asked = {}, "\n" .. (love.filesystem.read(FILE) or "")
    for _, n in ipairs(C.start) do
        if not asked:find("\n" .. n .. "\n", 1, true) and not has(n) then new[#new + 1] = n starting[n] = true end
    end
    request(new)
end
