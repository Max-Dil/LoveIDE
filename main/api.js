'use strict';
// «Паспорт» движка: спрашиваем у самого LÖVE, какие функции в нём есть. Так подсказки верны и для будущих версий.
const fs = require('fs'), path = require('path'), os = require('os');
const { WIN, DATA, slash, writeAtomic, run } = require('./util');
const engines = require('./engines');

const DUMP = `
local out = {}
local function sorted(t) local k = {} for n in pairs(t) do if type(n) == "string" and n:match("^[%a_][%w_]*$") then k[#k+1] = n end end table.sort(k) return k end
for _, m in ipairs(sorted(love)) do
  local v = love[m]
  if type(v) == "table" and not m:find("^_") then
    for _, f in ipairs(sorted(v)) do if type(v[f]) == "function" and not f:find("^_") then out[#out+1] = "love." .. m .. "." .. f end end
  elseif type(v) == "function" then out[#out+1] = "love." .. m end
end
local maj, min, rev = love.getVersion()
local f = io.open(arg[#arg], "w")
f:write(maj, ".", min, ".", rev, "\\n", table.concat(out, "\\n"), "\\n") f:close()
os.exit(0)
`;
async function passport(sha) {
  const dir = path.join(DATA, 'api', sha), list = path.join(dir, 'functions.txt');
  if (!fs.existsSync(list)) {
    const engine = await engines.ensure(sha, engines.HOST), t = fs.mkdtempSync(path.join(os.tmpdir(), 'loveide-api-'));
    try {
      fs.writeFileSync(path.join(t, 'main.lua'), DUMP);
      fs.writeFileSync(path.join(t, 'conf.lua'), 'function love.conf(t) t.window = false t.modules.window = true end');
      const tmp = path.join(t, 'out.txt');
      // имя ответа относительное: io.open в Windows не понимает русские буквы в полном пути
      await run(path.join(engine, WIN ? 'love.exe' : 'AppRun'), [t, 'out.txt'], { cwd: t, env: { ...process.env, SDL_VIDEO_DRIVER: 'offscreen', SDL_VIDEODRIVER: 'offscreen', ALSOFT_DRIVERS: 'null' }, timeout: 15000 });
      writeAtomic(list, fs.readFileSync(tmp));
    } finally { fs.rmSync(t, { recursive: true, force: true }); }
  }
  const [version, ...names] = fs.readFileSync(list, 'utf8').trim().split(/\r?\n/);
  return { version, names, dir };
}
/** Функции, которых ещё нет в описаниях языкового сервера, добавляем сами. */
function supplement(p, library) {
  const known = new Set();
  if (library) for (const f of fs.readdirSync(library, { recursive: true })) if (f.endsWith('.lua'))
    for (const m of fs.readFileSync(path.join(library, f), 'utf8').matchAll(/^function (love[\w.]*)\s*\(/gm)) known.add(m[1]);
  const lib = path.join(p.dir, 'library'), fresh = p.names.filter(n => !known.has(n));
  const mods = [...new Set(fresh.filter(n => n.split('.').length === 3).map(n => n.split('.')[1]))].filter(m => ![...known].some(k => k.startsWith(`love.${m}.`)));
  writeAtomic(path.join(lib, 'love-new.lua'), `---@meta\n-- Функции LÖVE ${p.version}, которых нет в общих описаниях. Файл создан LoveIDE.\n` +
    mods.map(m => `love.${m} = {}\n`).join('') + fresh.map(n => `---Есть в LÖVE ${p.version} (подробного описания пока нет). https://love2d.org/wiki/${n}\n---@return any ...\nfunction ${n}(...) end\n`).join(''));
  return { library: slash(lib), fresh: fresh.length };
}
module.exports = { passport, supplement };
