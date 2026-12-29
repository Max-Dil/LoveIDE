-- Мост отладки LoveIDE. Выполняется в процессе игры до её кода, файлы игры не меняет.
-- В готовые сборки игры не попадает никогда.
local native = ...
local ffi_ok = pcall(require, "ffi")
local jitlib = rawget(_G, "jit")
local type, tostring, tonumber, pairs, ipairs, select, pcall, rawget, next =
      type, tostring, tonumber, pairs, ipairs, select, pcall, rawget, next
local floor, min, max = math.floor, math.min, math.max
local sfmt, sbyte, srep = string.format, string.byte, string.rep
local concat, sort = table.concat, table.sort
local getinfo, getlocal, setlocal, getupvalue, setupvalue, sethook, traceback, dgetmeta =
      debug.getinfo, debug.getlocal, debug.setlocal, debug.getupvalue, debug.setupvalue, debug.sethook,
      debug.traceback, debug.getmetatable
local real_print, real_require, real_xpcall, load = print, require, xpcall, loadstring
local unpack = unpack
local ME = getinfo(1, "S").source

------------------------------------------------------------------ JSON
local function utf8_clean(s)
    if not s:find("[\128-\255]") then return s end
    local out, i, n = {}, 1, #s
    while i <= n do
        local c = sbyte(s, i)
        local len = c < 0x80 and 1 or c >= 0xC2 and c < 0xE0 and 2 or c >= 0xE0 and c < 0xF0 and 3
                    or c >= 0xF0 and c < 0xF5 and 4 or 0
        local ok = len > 0 and i + len - 1 <= n
        for k = 1, len - 1 do
            local b = ok and sbyte(s, i + k)
            if not b or b < 0x80 or b > 0xBF then ok = false end
        end
        if ok then out[#out + 1] = s:sub(i, i + len - 1); i = i + len
        else out[#out + 1] = "\\x" .. sfmt("%02X", c); i = i + 1 end
    end
    return concat(out)
end
local ESC = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }
local function jstr(s)
    return '"' .. utf8_clean(s):gsub('[%c"\\\127]', function(c) return ESC[c] or sfmt("\\u%04x", sbyte(c)) end) .. '"'
end
local ARRAY = {}
local function arr(t) return setmetatable(t, ARRAY) end
local function encode(v)
    local t = type(v)
    if t == "string" then return jstr(v)
    elseif t == "number" then
        if v ~= v or v == math.huge or v == -math.huge then return "null" end
        return sfmt("%.14g", v)
    elseif t == "boolean" then return tostring(v)
    elseif t == "table" then
        local out = {}
        if getmetatable(v) == ARRAY then
            for i = 1, #v do out[i] = encode(v[i]) end
            return "[" .. concat(out, ",") .. "]"
        end
        for k, x in next, v do out[#out + 1] = jstr(tostring(k)) .. ":" .. encode(x) end
        return "{" .. concat(out, ",") .. "}"
    end
    return "null"
end
local function decode(s)
    local i = 1
    local value
    local function ws() i = s:find("[^ \t\r\n]", i) or #s + 1 end
    local UN = { b = "\b", f = "\f", n = "\n", r = "\r", t = "\t" }
    local function u8(c)
        if c < 0x80 then return string.char(c)
        elseif c < 0x800 then return string.char(0xC0 + floor(c / 64), 0x80 + c % 64)
        elseif c < 0x10000 then return string.char(0xE0 + floor(c / 4096), 0x80 + floor(c / 64) % 64, 0x80 + c % 64)
        end
        return string.char(0xF0 + floor(c / 262144), 0x80 + floor(c / 4096) % 64, 0x80 + floor(c / 64) % 64, 0x80 + c % 64)
    end
    local function str()
        local out = {}
        i = i + 1
        while true do
            local j = s:find('["\\]', i)
            if not j then error("json") end
            out[#out + 1] = s:sub(i, j - 1)
            if s:sub(j, j) == '"' then i = j + 1; return concat(out) end
            local e = s:sub(j + 1, j + 1)
            if e == "u" then
                local c = tonumber(s:sub(j + 2, j + 5), 16)
                i = j + 6
                if c >= 0xD800 and c < 0xDC00 and s:sub(i, i + 1) == "\\u" then
                    c = 0x10000 + (c - 0xD800) * 1024 + tonumber(s:sub(i + 2, i + 5), 16) - 0xDC00
                    i = i + 6
                end
                out[#out + 1] = u8(c)
            else out[#out + 1] = UN[e] or e; i = j + 2 end
        end
    end
    function value()
        ws()
        local c = s:sub(i, i)
        if c == '"' then return str()
        elseif c == "{" then
            local t = {}
            i = i + 1; ws()
            if s:sub(i, i) == "}" then i = i + 1; return t end
            while true do
                ws(); local k = str(); ws(); i = i + 1
                t[k] = value(); ws()
                local e = s:sub(i, i); i = i + 1
                if e == "}" then return t end
            end
        elseif c == "[" then
            local t = {}
            i = i + 1; ws()
            if s:sub(i, i) == "]" then i = i + 1; return t end
            while true do
                t[#t + 1] = value(); ws()
                local e = s:sub(i, i); i = i + 1
                if e == "]" then return t end
            end
        elseif s:sub(i, i + 3) == "true" then i = i + 4; return true
        elseif s:sub(i, i + 4) == "false" then i = i + 5; return false
        elseif s:sub(i, i + 3) == "null" then i = i + 4; return nil end
        local a, b = s:find("^-?[%d.eE+-]+", i)
        i = b + 1
        return tonumber(s:sub(a, b))
    end
    return value()
end

------------------------------------------------------------------ состояние
local cfg = decode(os.getenv("LOVEIDE_CFG") or "{}")
local S = {
    paused = false, step = 0, speed = cfg.speed or 1, fpscap = cfg.fpscap or 0, wire = false,
    mode = cfg.mode or "auto", panel = { cfg.pw or 800, cfg.ph or 600 }, mute = cfg.mute, volume = 1,
    os = cfg.os, touch = cfg.touch, keys = cfg.keys ~= false, onerror = cfg.onerror ~= false,
}
local alive = true
local function send(t)
    if alive and not native.send(encode(t) .. "\n") then alive = false end
end

-- код самого моста и внутренностей LÖVE отладчик не показывает
local function is_foreign(src)
    return src == ME or src:sub(1, 1) ~= "@" and (src:find("^=%[") ~= nil or src:find("^=?boot") ~= nil or src:find("love%.") ~= nil)
end
local function src_name(src)
    if src:sub(1, 1) == "@" then src = src:sub(2) end
    return src
end

------------------------------------------------------------------ виртуальное время: пауза, шаг, скорость
local rawtime = os.clock
local vbase, rbase = 0, 0
local function vtime()
    if S.paused then return vbase end
    return vbase + (rawtime() - rbase) * S.speed
end
local function rebase() vbase = vtime(); rbase = rawtime() end

------------------------------------------------------------------ просмотр значений
local refs, refn = {}, 0
local GETTERS = { "getWidth", "getHeight", "getDimensions", "getPosition", "getX", "getY", "getAngle", "getLinearVelocity",
    "getMass", "getType", "getFilter", "getWrap", "getVolume", "getPitch", "isPlaying", "getDuration", "tell", "getCount",
    "getBodyCount", "getGravity", "getFormat", "getMipmapCount", "getSampleRate", "getChannelCount", "getVertexCount",
    "getFilename", "getSize", "getRadius", "getPoints", "getFriction", "getRestitution", "isActive", "isAwake", "isSensor" }

local function love_type(v)
    if type(v) ~= "userdata" then return end
    local ok, r = pcall(function() return v:type() end)
    return ok and type(r) == "string" and r or nil
end
local function short(v)
    local t = type(v)
    if t == "string" then
        if #v > 200 then return sfmt('"%s…" (%d байт)', v:sub(1, 200), #v) end
        return '"' .. v .. '"'
    elseif t == "table" then
        local n, parts = 0, {}
        for k, x in next, v do
            n = n + 1
            if n <= 4 then
                local tx = type(x)
                local sx = tx == "number" and sfmt("%.5g", x) or tx == "string" and '"' .. x:sub(1, 16) .. '"'
                           or tx == "boolean" and tostring(x) or tx == "table" and "{…}" or tx
                parts[#parts + 1] = (type(k) == "string" and k .. "=" or "") .. sx
            end
            if n > 100000 then break end
        end
        return "{" .. concat(parts, ", ") .. (n > 4 and ", …} (" .. n .. ")" or "}")
    elseif t == "function" then
        local i = getinfo(v, "S")
        return i.what == "C" and "function (встроенная)" or sfmt("function %s:%d", src_name(i.source), i.linedefined)
    elseif t == "userdata" then
        return love_type(v) or "userdata"
    elseif t == "number" then return sfmt("%.14g", v) end
    local ok, s = pcall(tostring, v)
    return ok and s or t
end
local function make_ref(parent)
    refn = refn + 1
    refs[refn] = parent
    return refn
end
local function entry(name, v, setter)
    local t = type(v)
    local e = { n = name, t = t, v = short(v) }
    if t == "table" or t == "userdata" and love_type(v) or t == "function" then e.r = make_ref({ v = v }) end
    if setter then e.s = make_ref({ set = setter }) end
    if t == "function" then
        local i = getinfo(v, "S")
        if i.source:sub(1, 1) == "@" then e.f = src_name(i.source); e.l = i.linedefined end
    end
    return e
end
local function children(ref, from)
    local node, out = refs[ref], arr {}
    if not node then return out, 0 end
    if node.list then return node.list(), 0 end
    local v, t = node.v, type(node.v)
    if t == "table" then
        local keys = {}
        for k in next, v do keys[#keys + 1] = k end
        sort(keys, function(a, b)
            local ta, tb = type(a), type(b)
            if ta ~= tb then return ta == "number" or tb ~= "number" and ta < tb end
            if ta == "number" or ta == "string" then return a < b end
            return tostring(a) < tostring(b)
        end)
        from = from or 1
        for i = from, min(#keys, from + 199) do
            local k = keys[i]
            out[#out + 1] = entry(type(k) == "string" and k or "[" .. short(k) .. "]", v[k], function(x) v[k] = x end)
        end
        local mt = dgetmeta(v)
        if from == 1 and mt then out[#out + 1] = entry("‹metatable›", mt) end
        return out, #keys
    elseif t == "function" then
        for i = 1, 60 do
            local n, x = getupvalue(v, i)
            if not n then break end
            out[#out + 1] = entry(n, x, function(y) setupvalue(v, i, y) end)
        end
    elseif t == "userdata" then
        for _, g in ipairs(GETTERS) do
            local ok, m = pcall(function() return v[g] end)
            if ok and type(m) == "function" then
                local r = { pcall(m, v) }
                if r[1] and #r > 1 then
                    local p = {}
                    for i = 2, #r do p[#p + 1] = short(r[i]) end
                    out[#out + 1] = { n = g .. "()", t = "get", v = concat(p, ", ") }
                end
            end
        end
    end
    return out, 0
end

-- стандартные имена Lua и LÖVE: в списке глобальных переменных игры они только мешают
local STD = {}
for k in pairs(_G) do STD[k] = true end
for _, k in ipairs { "love", "arg", "jit", "ffi", "bit", "utf8" } do STD[k] = true end

local function globals()
    local out, keys = arr {}, {}
    for k in next, _G do if not STD[k] then keys[#keys + 1] = k end end
    sort(keys, function(a, b) return tostring(a) < tostring(b) end)
    for _, k in ipairs(keys) do
        out[#out + 1] = entry(tostring(k), rawget(_G, k), function(v) rawset(_G, k, v) end)
    end
    return out
end
-- local-переменные файла видны как upvalue его функций (love.update, love.draw, ...)
local function file_locals()
    local out, seen, fseen = arr {}, {}, {}
    local function scan(f)
        if type(f) ~= "function" or fseen[f] then return end
        fseen[f] = true
        local info = getinfo(f, "S")
        if info.what == "C" or is_foreign(info.source) then return end
        for i = 1, 60 do
            local n, v = getupvalue(f, i)
            if not n then break end
            local id = n .. info.source
            if n ~= "" and not seen[id] then
                seen[id] = true
                local e = entry(n, v, function(x) setupvalue(f, i, x) end)
                e.src = src_name(info.source)
                out[#out + 1] = e
                if type(v) == "function" and #out < 400 then scan(v) end
            end
        end
    end
    local names = { "load", "update", "draw", "keypressed", "mousepressed", "resize", "run" }
    for _, n in ipairs(names) do scan(S.raw and S.raw[n] or rawget(love, n)) end
    sort(out, function(a, b) if a.src ~= b.src then return a.src < b.src end return a.n < b.n end)
    return out
end

local CALLBACKS = { "update", "draw", "load", "keypressed", "keyreleased", "mousepressed", "mousereleased", "mousemoved", "wheelmoved",
    "touchpressed", "touchreleased", "touchmoved", "gamepadpressed", "gamepadaxis", "textinput", "resize", "focus", "quit" }
local function compile(code, env)
    local f, err = load("return " .. code, "=консоль")
    if not f then f, err = load(code, "=консоль") end
    if f and env then setfenv(f, env) end
    return f, err
end
local function find_upvalue(name)
    for _, n in ipairs(CALLBACKS) do
        local f = rawget(love, n)
        if type(f) == "function" then
            for i = 1, 60 do
                local k, v = getupvalue(f, i)
                if not k then break end
                if k == name then return f, i, v end
            end
        end
    end
end
-- в консоли видны и глобальные, и local-переменные главных файлов
local console_env = setmetatable({}, {
    __index = function(_, k)
        local v = _G[k]
        if v ~= nil then return v end
        local _, _, u = find_upvalue(k)
        return u
    end,
    __newindex = function(_, k, v)
        if rawget(_G, k) == nil then
            local f, i = find_upvalue(k)
            if f then setupvalue(f, i, v); return end
        end
        rawset(_G, k, v)
    end,
})
local function evaluate(code, env)
    local f, err = compile(code, env or console_env)
    if not f then return false, tostring(err) end
    local r = { pcall(f) }
    if not r[1] then return false, tostring(r[2]) end
    local n = 0
    for k in pairs(r) do n = max(n, k) end
    local out = arr {}
    for i = 2, n do out[#out + 1] = entry("", r[i]) end
    return true, out
end

------------------------------------------------------------------ отладчик
local dbg = { bp = {}, count = 0, mode = nil, depth = 0, co = nil }
local handle, pump
local G = {}            -- настоящие функции love.graphics
local frames

local function stack_depth(from)
    local n = from
    while getinfo(n, "l") do n = n + 1 end
    return n - from
end

-- собрать стек; level считается от функции, вызвавшей collect
local function collect(level)
    local out, lv = arr {}, level + 1
    frames = {}
    while #out < 60 do
        local i = getinfo(lv, "nSlf")
        if not i then break end
        if i.what ~= "C" and not is_foreign(i.source) then
            local locals, seen, env = {}, {}, {}
            for n = 1, 200 do
                local k, v = getlocal(lv, n)
                if not k then break end
                if k:sub(1, 1) ~= "(" then
                    if seen[k] then locals[seen[k]] = nil end
                    locals[#locals + 1] = { k, v, n }
                    seen[k] = #locals
                    env[k] = v
                end
            end
            local id = #out + 1
            frames[id] = { locals = locals, func = i.func, env = env, seen = seen, set = {} }
            out[id] = { f = src_name(i.source), l = i.currentline, n = i.name or (i.what == "main" and "файл") or "функция" }
        end
        lv = lv + 1
    end
    return out
end
local function frame_vars(id)
    local fr = frames and frames[id]
    local L, U = arr {}, arr {}
    if not fr then return L, U end
    for i = 1, 200 do
        local x = fr.locals[i]
        if x then
            L[#L + 1] = entry(x[1], fr.env[x[1]], fr.live and function(v) fr.env[x[1]] = v; fr.set[x[3]] = { v } end or nil)
        end
    end
    for i = 1, 60 do
        local n, v = getupvalue(fr.func, i)
        if not n then break end
        if n ~= "" then U[#U + 1] = entry(n, v, function(x) setupvalue(fr.func, i, x) end) end
    end
    return L, U
end
local function frame_env(id)
    local fr = frames and frames[id]
    if not fr then return end
    return setmetatable({}, {
        __index = function(_, k)
            if fr.seen[k] then return fr.env[k] end
            for i = 1, 60 do
                local n, v = getupvalue(fr.func, i)
                if not n then break end
                if n == k then return v end
            end
            return getfenv(fr.func)[k]
        end,
        __newindex = function(_, k, v)
            if fr.seen[k] then
                fr.env[k] = v
                if fr.live then fr.set[fr.locals[fr.seen[k]][3]] = { v } end
                return
            end
            for i = 1, 60 do
                local n = getupvalue(fr.func, i)
                if not n then break end
                if n == k then setupvalue(fr.func, i, v); return end
            end
            _G[k] = v
        end,
    })
end

-- LÖVE не даёт читать события, пока включён холст
local function safe_pump()
    local g = G and G.getCanvas and love.window.isOpen()
    if g then G.push("all"); G.setCanvas() end
    S.pump()
    if g then G.pop() end
end
local function idle_events()
    if not (love and love.event and S.poll and love.window and love.window.isOpen()) then return end
    pcall(function()
        safe_pump()
        for name in S.poll() do
            if name == "quit" then native.exit() end
        end
    end)
end
-- игра стоит на месте, но отвечает IDE
local function freeze(until_fn)
    local mouse = love.mouse
    local rel, grab, vis
    if mouse and love.window and love.window.isOpen() then
        rel, grab, vis = mouse.getRelativeMode(), mouse.isGrabbed(), mouse.isVisible()
        if rel then mouse.setRelativeMode(false) end
        if grab then mouse.setGrabbed(false) end
        if not vis then mouse.setVisible(true) end
    end
    while not until_fn() do
        pump()
        idle_events()
        if love.timer and love.timer.sleep then love.timer.sleep(0.008) end
    end
    if rel then mouse.setRelativeMode(true) end
    if grab then mouse.setGrabbed(true) end
    if vis == false then mouse.setVisible(false) end
end

local update_hook
local in_break = false
local function stop_here(reason, level, extra)
    in_break = true
    sethook()
    local was = S.paused
    if not was then rebase(); S.paused = true end
    refs, refn = {}, 0
    local st = collect(level + 1)
    local first = getinfo(level + 1, "f")
    if reason ~= "error" and frames[1] and first and frames[1].func == first.func then frames[1].live = true end
    local msg = { e = "break", reason = reason, stack = st }
    for k, v in pairs(extra or {}) do msg[k] = v end
    send(msg)
    dbg.go = nil
    freeze(function() return dbg.go end)
    -- вернуть изменённые local-переменные верхней функции
    if frames[1] and frames[1].live then
        for n, v in pairs(frames[1].set) do setlocal(level + 1, n, v[1]) end
    end
    frames = nil
    if not was then S.paused = false; rbase = rawtime() end
    S.skip = true
    send { e = "resumed" }
    in_break = false
    local go = dbg.go
    dbg.go = nil
    return go
end

local function hook(_, line)
    local mode = dbg.mode
    local want = false
    local b, at = dbg.bp[line], dbg.at
    -- ушли с этой строки: в следующий раз на ней снова нужно остановиться
    if at and line ~= at.line and getinfo(2, "f").func == at.func then dbg.at, at = nil, nil end
    if not b and not mode then return end
    local i = getinfo(2, "Sf")
    local src = i.source
    -- после возврата из вызванной функции LuaJIT сообщает о той же строке ещё раз
    if at and at.line == line and at.func == i.func then return end
    if mode and not is_foreign(src) then
        if mode == "step" then want = "step"
        else
            local d = stack_depth(3)
            if mode == "next" and d <= dbg.depth or mode == "out" and d < dbg.depth then want = "step" end
        end
    end
    if b then
        local c = b[src_name(src)]
        if c then
            if type(c) == "string" then
                collect(2)
                local ok, r = evaluate(c, frame_env(1))
                if not ok then send { e = "log", level = "error", text = "Условие точки останова: " .. r }; want = "bp"
                elseif r[1] and r[1].v ~= "false" and r[1].v ~= "nil" then want = "bp" end
            else want = "bp" end
        end
    end
    if want then
        dbg.mode = nil
        dbg.at = { line = line, func = i.func }
        local depth = stack_depth(3)
        local go = stop_here(want, 2)
        dbg.mode = go ~= "continue" and go or nil
        dbg.depth = depth
        update_hook()
    end
end
function update_hook()
    if in_break then return end
    if dbg.count > 0 or dbg.mode then
        -- скомпилированный JIT-код не вызывает хуки, поэтому на время отладки JIT выключается
        if jitlib then jitlib.off(); jitlib.flush() end
        sethook(hook, "l")
    else
        sethook()
        if jitlib and cfg.jit ~= false then jitlib.on() end
    end
end
local function set_breakpoints(list)
    dbg.bp, dbg.count = {}, 0
    for _, b in ipairs(list or {}) do
        local t = dbg.bp[b.l] or {}
        dbg.bp[b.l] = t
        t[b.f] = b.c and b.c ~= "" and b.c or true
        dbg.count = dbg.count + 1
    end
    update_hook()
end

-- ошибка игры: стек ещё жив, поэтому показываем переменные всех функций
local reported
local function on_error(msg, level)
    msg = tostring(msg)
    if reported == msg then return end
    reported = msg
    local tb = traceback("", level + 1)
    if S.onerror and alive then stop_here("error", level + 1, { msg = msg, trace = tb })
    else send { e = "error", msg = msg, trace = tb } end
end
function xpcall(f, h, ...)
    local caller = getinfo(2, "S")
    if caller and type(h) == "function" and not caller.source:find("^@") and is_foreign(caller.source) then
        local orig = h
        h = function(m, ...)
            pcall(on_error, m, 2)
            return orig(m, ...)
        end
    end
    return real_xpcall(f, h, ...)
end

------------------------------------------------------------------ вывод
function print(...)
    local n, p = select("#", ...), {}
    for i = 1, n do p[i] = tostring((select(i, ...))) end
    local i = getinfo(2, "Sl")
    send { e = "log", level = "print", text = concat(p, "\t"), f = i and i.source:sub(1, 1) == "@" and src_name(i.source) or nil,
           l = i and i.currentline or nil }
    if not alive then real_print(...) end
end

------------------------------------------------------------------ профайлер
local prof = { on = false }
local function prof_start()
    if prof.on then return end
    local ok, p = pcall(real_require, "jit.profile")
    if not ok then send { e = "log", level = "error", text = "Профайлер недоступен в этой сборке LuaJIT" }; return end
    prof.lib, prof.on, prof.n, prof.self, prof.total, prof.line, prof.vm = p, true, 0, {}, {}, {}, {}
    p.start("li1", function(th, samples, vm)
        local at = p.dumpstack(th, "pl", 1)
        if at:find("bridge.lua", 1, true) then return end
        prof.n = prof.n + samples
        prof.vm[vm] = (prof.vm[vm] or 0) + samples
        prof.line[at] = (prof.line[at] or 0) + samples
        local st, first, seen = p.dumpstack(th, "pF\n", 40), true, {}
        for fn in st:gmatch("[^\n]+") do
            if first then prof.self[fn] = (prof.self[fn] or 0) + samples; first = false end
            if not seen[fn] then seen[fn] = true; prof.total[fn] = (prof.total[fn] or 0) + samples end
        end
    end)
end
local function top(t, n)
    local keys, out = {}, arr {}
    for k in pairs(t) do keys[#keys + 1] = k end
    sort(keys, function(a, b) return t[a] > t[b] end)
    for i = 1, min(n, #keys) do out[i] = { n = keys[i], c = t[keys[i]] } end
    return out
end
local function prof_send()
    local fn = arr {}
    for _, x in ipairs(top(prof.total, 60)) do fn[#fn + 1] = { n = x.n, total = x.c, self = prof.self[x.n] or 0 } end
    send { e = "prof", n = prof.n, on = prof.on, fn = fn, line = top(prof.line, 40), vm = prof.vm }
end
local function prof_stop()
    if not prof.on then return end
    prof.lib.stop()
    prof.on = false
    prof_send()
end

------------------------------------------------------------------ масштаб: игра рисует в холст своего размера
local V = { on = false, w = 800, h = 600 }
local W, M = {}, {}
local function view()   -- куда вписан холст
    local pw, ph = G.getDimensions()
    local s = min(pw / V.w, ph / V.h)
    if s >= 1 and cfg.integer then s = floor(s) end
    return floor((pw - V.w * s) / 2), floor((ph - V.h * s) / 2), s
end
local function bind()
    if not V.on then return end
    if not V.canvas or V.cw ~= V.w or V.ch ~= V.h then
        V.canvas = G.newCanvas(V.w, V.h, { dpiscale = 1, msaa = V.msaa or 0 })
        V.cw, V.ch = V.w, V.h
        V.target = { V.canvas, stencil = true, depth = true }
        G.setCanvas(V.target)
        G.clear(0, 0, 0, 1)
    end
    G.setCanvas(V.target)
end
local function to_game(x, y)
    if not V.on then return x, y end
    local ox, oy, s = view()
    return (x - ox) / s, (y - oy) / s
end

------------------------------------------------------------------ кадр
local fr = { n = 0, times = arr {}, last = 0, t0 = 0, clear = nil, upd = 0, drw = 0, pre = 0, sent = 0, cnt = 0 }
local tracked = { image = setmetatable({}, { __mode = "k" }), code = {} }

function pump()
    -- IDE закрылась или упала: игра без неё не нужна
    if not alive then native.exit() end
    local d = native.recv()
    if d == nil then
        native.exit()
    end
    if d == "" then return end
    S.buf = (S.buf or "") .. d
    while true do
        local i = S.buf:find("\n", 1, true)
        if not i then break end
        local l = S.buf:sub(1, i - 1)
        S.buf = S.buf:sub(i + 1)
        local ok, cmd = pcall(decode, l)
        if ok and cmd then
            local good, err = pcall(handle, cmd)
            if not good then send { e = "log", level = "error", text = "LoveIDE: " .. tostring(err) } end
        end
    end
end

local function send_stats(now)
    local st = S.stats or {}
    local x, y = 0, 0
    if love.mouse then x, y = love.mouse.getPosition() end
    local w, h = love.graphics.getDimensions()
    local n = max(fr.cnt, 1)
    send { e = "stats", ft = fr.times, fps = fr.cnt / max(now - fr.sent, 1e-6), mem = collectgarbage("count"),
           upd = fr.upd / n * 1000, drw = fr.drw / n * 1000, pre = fr.pre / n * 1000,
           draws = st.drawcalls, batched = st.drawcallsbatched, canvases = st.canvasswitches, shaders = st.shaderswitches,
           images = st.images or st.textures, fonts = st.fonts, buffers = st.buffers,
           vram = st.texturememory, bufmem = st.buffermemory, mx = x, my = y, w = w, h = h, frame = fr.n, paused = S.paused }
    fr.times, fr.cnt, fr.upd, fr.drw, fr.pre, fr.sent = arr {}, 0, 0, 0, 0, now
end

local shot_wanted, shot_id
local function take_shot()
    local path, id = shot_wanted, shot_id
    shot_wanted, shot_id = nil, nil
    local function save(img)
        local data = img:encode("png"):getString()
        local f, err
        if native.write then f = native.write(path, data) or nil
        else f, err = io.open(path, "wb"); if f then f:write(data); f:close() end end
        if id then send { e = "reply", id = id, ok = f and true or false, r = f and path or tostring(err) }
        elseif f then send { e = "shot", path = path }
        else send { e = "log", level = "error", text = "Снимок не сохранился: " .. tostring(err) } end
    end
    if V.on and V.canvas then
        G.setCanvas()
        save(love.graphics.readbackTexture and love.graphics.readbackTexture(V.canvas) or V.canvas:newImageData())
    else
        G.captureScreenshot(save)
    end
end

------------------------------------------------------------------ ввод от ИИ-агента: клавиши и мышь без настоящей клавиатуры
local IN = { q = {}, at = 1 }
S.vkeys, S.vbtn = {}, {}
local function scancode(key) return love.keyboard.getScancodeFromKey(key) end
local function put(name, ...) love.event.push("loveide_in", name, ...) end
-- палец — это cdata, в очередь событий LÖVE его не принимает: подставим при чтении
local function put_touch(name, ...) S.finger = S.FINGER; love.event.push("loveide_touch", name, ...) end
local function put_move(x, y)
    local ox, oy = love.mouse.getPosition()
    S.vmouse = { x, y }
    if S.touch then if S.finger then put_touch("touchmoved", x, y, x - ox, y - oy, 1) end
    else put("mousemoved", x, y, x - ox, y - oy, false) end
end
local DO = {}
function DO.down(i) local sc = scancode(i.key); S.vkeys[i.key], S.vkeys["#" .. sc] = true, true; put("keypressed", i.key, sc, false) end
function DO.up(i) local sc = scancode(i.key); S.vkeys[i.key], S.vkeys["#" .. sc] = nil, nil; put("keyreleased", i.key, sc) end
function DO.text(i) put("textinput", i.s) end
function DO.move(i) put_move(i.x, i.y) end
function DO.mdown(i)
    put_move(i.x, i.y)
    S.vbtn[i.b] = true
    if S.touch then put_touch("touchpressed", i.x, i.y, 0, 0, 1) end
    put("mousepressed", i.x, i.y, i.b, S.touch and true or false, 1)
end
function DO.mup(i)
    put_move(i.x, i.y)
    S.vbtn[i.b] = nil
    if S.touch then put_touch("touchreleased", i.x, i.y, 0, 0, 0); S.finger = nil end
    put("mousereleased", i.x, i.y, i.b, S.touch and true or false, 1)
end
function DO.wheel(i) put("wheelmoved", i.x or 0, i.y or 0) end
function DO.done(i) send { e = "reply", id = i.id, ok = true, r = fr.n } end
local function run_input()
    while IN.q[IN.at] do
        local i = IN.q[IN.at]
        if i.k == "wait" then
            IN.wake = IN.wake or vtime() + i.t
            if vtime() < IN.wake then return end
            IN.wake = nil
        else
            local ok, err = pcall(DO[i.k], i)
            if not ok then
                local id
                for n = IN.at, #IN.q do if IN.q[n].k == "done" then id = IN.q[n].id break end end
                S.vkeys, S.vbtn, IN.q, IN.at, S.finger = {}, {}, {}, 1, nil
                return send { e = "reply", id = id, ok = false, r = tostring(err) }
            end
        end
        IN.at = IN.at + 1
    end
    IN.q, IN.at = {}, 1
end

local function after_event_reset() fr.t0 = rawtime(); fr.clear = nil end

local function present()
    local t1 = rawtime()
    S.stats = G.getStats()
    if shot_wanted then local ok, e = pcall(take_shot); if not ok then send { e = "log", level = "error", text = tostring(e) } end end
    if V.on and V.canvas then
        G.setCanvas()
        G.push("all")
        G.reset()
        if G.setWireframe then G.setWireframe(false) end
        G.clear(0.05, 0.04, 0.11, 1)
        local x, y, s = view()
        V.canvas:setFilter(cfg.smooth == false and "nearest" or "linear", s == floor(s) and "nearest" or cfg.smooth == false and "nearest" or "linear")
        G.setBlendMode("none")
        G.draw(V.canvas, x, y, 0, s, s)
        G.pop()
    end
    if S.hint then
        local left = S.hint[2] - rawtime()
        if left <= 0 then S.hint = nil
        else
            G.push("all"); G.reset()
            S.font = S.font or G.newFont(15)
            local w, a = S.font:getWidth(S.hint[1]) + 36, min(1, left * 2)
            local x = floor((G.getWidth() - w) / 2)
            G.setFont(S.font)
            G.setColor(0.1, 0.06, 0.22, 0.88 * a); G.rectangle("fill", x, 16, w, 36, 12)
            G.setColor(1, 1, 1, a); G.print(S.hint[1], x + 18, 24)
            G.pop()
        end
    end
    G.present()
    bind()
    if S.wire and G.setWireframe then G.setWireframe(true) end
    local t2 = rawtime()
    if S.skip then S.skip, fr.last, fr.clear = nil, 0, nil end
    if fr.last > 0 then fr.times[#fr.times + 1] = floor((t2 - fr.last) * 100000 + 0.5) / 100 end
    fr.last = t2
    fr.cnt, fr.n = fr.cnt + 1, fr.n + 1
    dbg.at = nil
    fr.pre = fr.pre + (t2 - t1)
    if fr.clear then
        fr.upd = fr.upd + max(fr.clear - fr.t0, 0)
        fr.drw = fr.drw + max(t1 - fr.clear, 0)
    end
    fr.t0, fr.clear = t2, nil
    if t2 - fr.sent > 0.1 or fr.n == 1 then send_stats(t2) end
    if prof.on and t2 - (prof.sent or 0) > 0.7 then prof.sent = t2; prof_send() end
    pump()
    if S.fpscap > 0 then
        local left = 1 / S.fpscap - (rawtime() - (S.capt or 0))
        if left > 0 then love.timer.sleep(left) end
        S.capt = rawtime()
    end
    if IN.q[1] then run_input() end
    if S.paused then
        if S.step > 0 then S.step = S.step - 1 end
        if S.step == 0 then
            if S.was_step then S.was_step = false; send_stats(rawtime()); send { e = "stepped", frame = fr.n } end
            freeze(function() return not S.paused or S.step > 0 end)
        end
        if S.paused then vbase = vbase + 1 / 60; S.was_step = true end
        fr.last = 0
        after_event_reset()
    end
end

------------------------------------------------------------------ горячая замена
local function hot_reload(path)
    if path:find("%.lua$") then
        local name = path:gsub("%.lua$", "")
        local keys = { name, (name:gsub("/", ".")), (name:gsub("/init$", "")), (name:gsub("/init$", ""):gsub("/", ".")) }
        local key
        for _, k in ipairs(keys) do if package.loaded[k] ~= nil then key = k break end end
        if not key and path ~= "main.lua" and path ~= "conf.lua" and not tracked.code[path] then return end -- игра этот файл не загружала
        if not key then return send { e = "reload", path = path, ok = false, restart = true, why = "этот файл нельзя заменить на ходу" } end
        local f, err = love.filesystem.load(path)
        if not f then return send { e = "reload", path = path, ok = false, why = tostring(err) } end
        local ok, new = pcall(f, key)
        if not ok then return send { e = "reload", path = path, ok = false, why = tostring(new) } end
        local old = package.loaded[key]
        if type(old) == "table" and type(new) == "table" then
            -- меняем только функции: данные (состояние игры) остаются прежними
            for k, v in pairs(new) do
                if type(v) == "function" or old[k] == nil then old[k] = v end
            end
        elseif new ~= nil then package.loaded[key] = new
        else package.loaded[key] = true end
        return send { e = "reload", path = path, ok = true }
    end
    local n = 0
    for img, file in pairs(tracked.image) do
        if file == path then
            local ok = pcall(function()
                local data = love.image.newImageData(path)
                assert(data:getWidth() == img:getPixelWidth() and data:getHeight() == img:getPixelHeight())
                img:replacePixels(data)
            end)
            if ok then n = n + 1 end
        end
    end
    send { e = "reload", path = path, ok = n > 0, restart = n == 0, why = "файл подхватится после перезапуска" }
end

------------------------------------------------------------------ команды IDE
local function set_volume(v)
    if love.audio and S.raw_setvolume then S.raw_setvolume(S.mute and 0 or v) end
end
local C = {}
function C.pause(m)
    if in_break then return end
    if m.on == S.paused then return end
    rebase()
    S.paused = m.on
    rbase = rawtime()
    if love.audio then
        if m.on then S.sources = love.audio.pause() elseif S.sources then love.audio.play(S.sources); S.sources = nil end
    end
    send { e = "paused", on = m.on }
end
function C.step(m) if S.paused and not in_break then S.step = m.n or 1 end end
function C.speed(m) rebase(); S.speed = m.v end
function C.fpscap(m) S.fpscap = m.v end
function C.vsync(m) if love.window then love.window.setVSync(m.on and 1 or 0) end end
function C.wire(m) S.wire = m.on; if G.setWireframe then G.setWireframe(m.on) end end
function C.mute(m) S.mute = m.on; set_volume(S.volume) end
function C.touch(m) S.touch = m.on end
function C.hint(m) S.hint = { m.text, rawtime() + 3 } end
function C.gc() collectgarbage(); collectgarbage() end
function C.panel(m) S.panel = { m.w, m.h } end
function C.shot(m)
    shot_wanted, shot_id = m.path, m.id
    if in_break then
        -- кадр не дорисован, но в режиме «Вписать» всё, что успело появиться, лежит в холсте
        if not (V.on and V.canvas) then
            shot_wanted, shot_id = nil, nil
            return send { e = "reply", id = m.id, ok = false, r = "игра остановлена посреди кадра, снять его нельзя" }
        end
        G.push("all"); local ok, err = pcall(take_shot); G.pop()
        if not ok then send { e = "reply", id = m.id, ok = false, r = tostring(err) } end
        return
    end
    if S.paused and not in_break then S.step = 1 end
end
function C.input(m)
    if in_break then return send { e = "reply", id = m.id, ok = false, r = "игра остановлена отладчиком" } end
    if not (love.window and love.window.isOpen() and love.mouse and love.keyboard) then
        return send { e = "reply", id = m.id, ok = false, r = "у игры нет окна, мыши или клавиатуры" }
    end
    for _, i in ipairs(m.list) do IN.q[#IN.q + 1] = i end
    IN.q[#IN.q + 1] = { k = "done", id = m.id }
end
function C.size(m)
    if not V.on then return end
    V.w, V.h = m.w, m.h
    if love.event then love.event.push("resize", m.w, m.h) end
end
function C.integer(m) cfg.integer = m.on end
function C.smooth(m) cfg.smooth = m.on end
function C.bps(m) set_breakpoints(m.list) end
function C.go(m) if in_break then dbg.go = m.mode elseif m.mode == "step" then dbg.mode = "step"; update_hook() end end
function C.prof(m) if m.on then prof_start() else prof_stop() end end
function C.reload(m) hot_reload(m.path) end
function C.quit()
    -- обычный выход, чтобы сработал love.quit и игра успела сохраниться
    if in_break or S.paused or not love.event then native.exit() end
    love.event.quit()
end
function C.eval(m)
    local env = m.frame and frame_env(m.frame) or nil
    local ok, r = evaluate(m.code, env)
    send { e = "reply", id = m.id, ok = ok, r = r }
end
function C.watch(m)
    local out = arr {}
    local env = m.frame and frame_env(m.frame) or nil
    for i, x in ipairs(m.list) do
        local ok, r = evaluate(x, env)
        out[i] = ok and (r[1] or { v = "nil", t = "nil" }) or { v = r, t = "error" }
    end
    send { e = "reply", id = m.id, ok = true, r = out }
end
function C.vars(m)
    if m.fresh and not in_break then refs, refn = {}, 0 end
    local r = {}
    if m.frame and frames then r.locals, r.up = frame_vars(m.frame) else r.file = file_locals() end
    r.globals = globals()
    send { e = "reply", id = m.id, ok = true, r = r }
end
-- значение вместе с содержимым таблиц одним ответом. Свои ссылки убираем: у панели отладки они свои
local function tree(e, depth, left)
    local o = { n = e.n, t = e.t, v = e.v, src = e.src }
    if depth > 0 and e.r and e.t ~= "function" then
        local list, total = children(e.r)
        o.c = arr {}
        for _, c in ipairs(list) do
            if left[1] <= 0 then break end
            left[1] = left[1] - 1
            if c.n ~= "‹metatable›" then o.c[#o.c + 1] = tree(c, depth - 1, left) end
        end
        o.total = max(total or 0, #list)
    end
    return o
end
function C.inspect(m)
    local was, left, depth, out = refn, { m.limit or 300 }, m.depth or 0, {}
    local ok, err = pcall(function()
        local function all(list) local r = arr {}; for i, e in ipairs(list) do r[i] = tree(e, depth, left) end return r end
        if m.code then
            local f, bad = compile(m.code, m.frame and frame_env(m.frame) or console_env)
            if not f then error(bad, 0) end
            local function pack(...) return select("#", ...), { ... } end
            local n, r = pack(pcall(f))
            if not r[1] then error(tostring(r[2]), 0) end
            out.values = arr {}
            for i = 2, n do
                local e = entry("", r[i])
                if e.t == "string" then e.v = r[i]:sub(1, 20000) end
                out.values[i - 1] = tree(e, depth, left)
            end
        else
            if m.frame and frames then
                local L, U = frame_vars(m.frame)
                out.locals, out.up = all(L), all(U)
            else out.file = all(file_locals()) end
            out.globals = all(globals())
        end
    end)
    for i = was + 1, refn do refs[i] = nil end
    refn = was
    send { e = "reply", id = m.id, ok = ok, r = ok and out or tostring(err) }
end
function C.children(m)
    local list, total = children(m.ref, m.from)
    send { e = "reply", id = m.id, ok = true, r = list, total = total }
end
function C.set(m)
    local node = refs[m.ref]
    local f, err = compile(m.code, frames and frame_env(m.frame or 1) or console_env)
    local ok, v
    if f then ok, v = pcall(f) else ok, v = false, err end
    if ok and node and node.set then node.set(v) end
    send { e = "reply", id = m.id, ok = ok and node ~= nil, r = ok and entry("", v) or tostring(v) }
end
-- «паспорт» движка: что на самом деле есть в этой версии LÖVE (для подсказок в редакторе)
function handle(m)
    local f = C[m.c]
    if f then f(m) end
end

------------------------------------------------------------------ подключение к модулям LÖVE по мере их загрузки
local patch = {}
patch["love.timer"] = function(t)
    rawtime = t.getTime
    rbase = rawtime(); vbase = rbase
    local last, dt = vbase, 0
    t.getTime = vtime
    local real_step = t.step
    function t.step()
        real_step()
        local n = vtime()
        dt = n - last
        last = n
        fr.t0 = rawtime()
        return dt
    end
    function t.getDelta() return dt end
end
patch["love.graphics"] = function(g)
    for k, v in pairs(g) do G[k] = v end
    g.present = present
    function g.clear(...)
        if not fr.clear then fr.clear = rawtime() end
        return G.clear(...)
    end
    function g.setCanvas(a, ...)
        if a == nil and V.on then return bind() end
        return G.setCanvas(a, ...)
    end
    function g.getCanvas(...)
        local c = G.getCanvas(...)
        if V.on and (c == V.canvas or type(c) == "table" and c[1] and (c[1] == V.canvas or type(c[1]) == "table" and c[1][1] == V.canvas)) then return nil end
        return c
    end
    function g.reset() G.reset(); bind() end
    local function dims(name, i)
        local real = G[name]
        if not real then return end
        g[name] = function(...)
            if not V.on then return real(...) end
            if i == 1 then return V.w elseif i == 2 then return V.h end
            return V.w, V.h
        end
    end
    dims("getWidth", 1); dims("getHeight", 2); dims("getDimensions")
    dims("getPixelWidth", 1); dims("getPixelHeight", 2); dims("getPixelDimensions")
    local fsload = love.filesystem and love.filesystem.load
    if fsload then love.filesystem.load = function(name, ...) tracked.code[tostring(name)] = true; return fsload(name, ...) end end
    for _, n in ipairs { "newImage", "newTexture" } do
        local real = G[n]
        if real then
            g[n] = function(src, ...)
                local img = real(src, ...)
                if type(src) == "string" then tracked.image[img] = src end
                return img
            end
        end
    end
end
patch["love.window"] = function(w)
    for k, v in pairs(w) do W[k] = v end
    local cur = { 800, 600, {} }
    local function setmode(real, ww, hh, f)
        local fl = {}
        for k, v in pairs(f or {}) do fl[k] = v end
        local resizable = fl.resizable
        if fl.fullscreen then send { e = "fullscreen", on = true } end
        if not native.embedded then return real(ww, hh, f) end
        cur = { ww, hh, fl }
        fl.fullscreen, fl.centered, fl.x, fl.y, fl.displayindex = false, false, nil, nil, nil
        fl.borderless, fl.minwidth, fl.minheight = false, nil, nil
        local mode = S.mode
        if mode == "auto" then mode = (resizable or f and f.fullscreen or ww == 0) and "fill" or "scale" end
        if cfg.vw then mode = "scale"; ww, hh = cfg.vw, cfg.vh end
        S.real_mode = mode
        send { e = "mode", mode = mode == "native" and "native" or "fill", w = ww, h = hh, view = mode }
        if love.graphics and G.setCanvas and V.canvas then pcall(G.setCanvas) end
        V.on, V.canvas, V.msaa = false, nil, fl.msaa
        local ok, err
        if mode == "native" then ok, err = real(ww, hh, fl)
        else
            fl.resizable = true
            ok, err = real(S.panel[1], S.panel[2], fl)
        end
        if ok and mode == "scale" then
            V.w, V.h = ww == 0 and S.panel[1] or ww, hh == 0 and S.panel[2] or hh
            V.on = true
            if love.graphics and G.newCanvas then bind() end
        end
        return ok, err
    end
    function w.setMode(ww, hh, f) return setmode(W.setMode, ww, hh, f) end
    if W.updateMode then
        function w.updateMode(ww, hh, f)
            if type(ww) == "table" then f, ww, hh = ww, cur[1], cur[2] end
            local fl = {}
            for k, v in pairs(cur[3]) do fl[k] = v end
            for k, v in pairs(f or {}) do fl[k] = v end
            return setmode(W.updateMode, ww or cur[1], hh or cur[2], fl)
        end
    end
    function w.getMode()
        local a, b, f = W.getMode()
        if V.on then f.resizable = cur[3].resizable or false; return V.w, V.h, f end
        return a, b, f
    end
    if native.embedded then
        local fs = false
        function w.setFullscreen(on, ...) fs = on; send { e = "fullscreen", on = on and true or false }; return true end
        function w.getFullscreen() return fs, "desktop" end
        function w.setPosition() end
        function w.maximize() end
        function w.minimize() end
        function w.hasFocus() return S.focus ~= false end
    end
    if W.setTitle then
        function w.setTitle(t) W.setTitle(t); send { e = "title", text = tostring(t) } end
    end
end
patch["love.mouse"] = function(m)
    for k, v in pairs(m) do M[k] = v end
    function m.getPosition()
        if S.vmouse then return S.vmouse[1], S.vmouse[2] end
        return to_game(M.getPosition())
    end
    function m.getX() return (m.getPosition()) end
    function m.getY() return (select(2, m.getPosition())) end
    function m.isDown(...)
        for i = 1, select("#", ...) do if S.vbtn[(select(i, ...))] then return true end end
        return M.isDown(...)
    end
    function m.setPosition(x, y)
        S.vmouse = nil
        if V.on then local ox, oy, s = view(); x, y = x * s + ox, y * s + oy end
        return M.setPosition(x, y)
    end
    function m.setX(x) m.setPosition(x, m.getY()) end
    function m.setY(y) m.setPosition(m.getX(), y) end
end
patch["love.keyboard"] = function(k)
    local down, scan = k.isDown, k.isScancodeDown
    function k.isDown(...)
        for i = 1, select("#", ...) do if S.vkeys[(select(i, ...))] then return true end end
        return down(...)
    end
    function k.isScancodeDown(...)
        for i = 1, select("#", ...) do if S.vkeys["#" .. tostring((select(i, ...)))] then return true end end
        return scan(...)
    end
end
patch["love.touch"] = function(t)
    local real = t.getPosition
    function t.getPosition(id)
        if id == S.finger then return love.mouse.getPosition() end
        return to_game(real(id))
    end
    local touches = t.getTouches
    function t.getTouches()
        local r = touches()
        if S.finger then r[#r + 1] = S.finger end
        return r
    end
end
patch["love.system"] = function(s)
    local real = s.getOS
    function s.getOS() return S.os or real() end
end
patch["love.audio"] = function(a)
    S.raw_setvolume = a.setVolume
    function a.setVolume(v) S.volume = v; set_volume(v) end
    function a.getVolume() return S.volume end
    if S.mute then set_volume(1) end
end
patch["love.event"] = function(ev)
    local real = ev.poll
    S.poll, S.pump = real, ev.pump
    function ev.pump(...)
        if not V.on then return S.pump(...) end
        safe_pump()
    end
    local FINGER = ffi_ok and real_require("ffi").cast("void*", 1) or 1
    S.FINGER = FINGER
    -- клавиши IDE, пока клавиатура у игры
    local function ide_key(key, isrepeat)
        if not S.keys then return end
        local k = love.keyboard
        local ctrl, shift = k and k.isDown("lctrl", "rctrl"), k and k.isDown("lshift", "rshift")
        local a
        if key == "f11" then a = "fullscreen"
        elseif key == "escape" and shift then a = "leave"
        elseif key == "f5" and ctrl then a = "restart"
        elseif key == "f5" and shift then a = "stop"
        elseif key == "f6" then a = "pause"
        elseif key == "f7" then a = "frame" end
        if a and not isrepeat then send { e = "key", action = a } end
        return a
    end
    local function convert(name, a, b, c, d, e, f, ...)
        if name == "loveide_in" then return a, b, c, d, e, f, ... end
        if name == "loveide_touch" then return a, FINGER, b, c, d, e, f, ... end
        if name == "mousemoved" then S.vmouse = nil end
        if name == "keypressed" or name == "keyreleased" then
            if name == "keypressed" and ide_key(a, c) then return nil end
        elseif name == "focus" then S.focus = a
        elseif name == "resize" then
            if V.on then return nil end
        elseif name == "mousemoved" then
            local _, _, s = 0, 0, 1
            if V.on then _, _, s = view() end
            a, b = to_game(a, b)
            c, d = c / s, d / s
            if S.touch then
                if not S.finger then return nil end
                return "touchmoved", FINGER, a, b, c, d, 1
            end
        elseif name == "mousepressed" or name == "mousereleased" then
            a, b = to_game(a, b)
            if S.touch then
                S.finger = name == "mousepressed" and FINGER or nil
                love.event.push(name == "mousepressed" and "loveide_tp" or "loveide_tr", a, b)
                -- LÖVE на телефоне присылает и касание, и щелчок мыши
                return name, a, b, 1, true, e, f, ...
            end
        elseif name == "loveide_tp" then return "touchpressed", FINGER, a, b, 0, 0, 1
        elseif name == "loveide_tr" then return "touchreleased", FINGER, a, b, 0, 0, 0
        elseif (name == "touchpressed" or name == "touchmoved" or name == "touchreleased") and V.on then
            local _, _, s = view()
            b, c = to_game(b, c)
            d, e = d / s, e / s
        end
        return name, a, b, c, d, e, f, ...
    end
    function ev.poll()
        local iter = real()
        local function nxt(name, ...)
            if name == nil then return nil end
            return name, ...
        end
        local function take()
            while true do
                local r = { iter() }
                if r[1] == nil then return nil end
                local o = { convert(unpack(r, 1, 9)) }
                if o[1] ~= nil then return nxt(unpack(o, 1, 9)) end
            end
        end
        return take
    end
    if ev.wait then
        local rw = ev.wait
        function ev.wait()
            while true do
                local o = { convert(rw()) }
                if o[1] ~= nil then return unpack(o, 1, 9) end
                pump()
            end
        end
    end
end

local patched = {}
function require(name)
    local r = real_require(name)
    local p = patch[name]
    if p and not patched[name] and type(r) == "table" then
        patched[name] = true
        p(r)
    end
    return r
end

if cfg.jit == false and jitlib then jitlib.off() end
set_breakpoints(cfg.bps)
send { e = "hello", jit = jitlib and jitlib.version, arch = jitlib and jitlib.arch }
