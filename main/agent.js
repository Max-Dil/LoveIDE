'use strict';
// То, что нужно ИИ-агентам от системы: команды терминала, картинки, справка по LÖVE.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const { nativeImage } = require('electron');
const { WIN, ROOT, UserError, which, slash } = require('./util');

let emit = () => {}, id = 0;
const procs = new Map();

/** Команда в фоне: вывод уходит событиями exec. */
function exec({ command, cwd, env }) {
  const n = ++id, sh = WIN ? which('pwsh') || 'powershell.exe' : which('bash') || '/bin/sh';
  const args = WIN ? ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`] : ['-c', command];
  // своя группа процессов, чтобы остановить и всё, что команда запустит
  const p = cp.spawn(sh, args, { cwd, env: { ...env, TERM: 'dumb', NO_COLOR: '1' }, detached: !WIN, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  procs.set(n, p);
  for (const s of [p.stdout, p.stderr]) { s.setEncoding('utf8'); s.on('data', d => emit('exec', { id: n, d })); }
  const end = (code, err) => { if (procs.delete(n)) emit('exec', { id: n, exit: code, err }); };
  p.on('error', e => end(null, e.message));
  // «close» не наступит, пока жив фоновый потомок, поэтому ждём выхода самой команды и чуть-чуть остатков вывода
  p.on('exit', (code, signal) => setTimeout(() => end(code ?? signal), 150));
  return n;
}
function kill(n) {
  const p = procs.get(n); if (!p) return false;
  if (WIN) cp.spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => p.kill());
  else try { process.kill(-p.pid, 'SIGTERM'); setTimeout(() => { if (procs.has(n)) try { process.kill(-p.pid, 'SIGKILL'); } catch { /* уже закрыта */ } }, 1500); } catch { /* уже закрыта */ }
  return true;
}
const killAll = () => { for (const n of procs.keys()) kill(n); };

let shots = 0;
const shotPath = () => slash(path.join(os.tmpdir(), `loveide-shot-${process.pid}-${++shots}.png`));
/** Картинка в виде, который понимает модель: PNG не шире max точек. */
function image(file, { max = 1600, remove } = {}) {
  const img = nativeImage.createFromPath(path.normalize(file)); if (remove) fs.rmSync(file, { force: true });
  if (img.isEmpty()) throw new UserError('Картинка не открывается: нужен PNG или JPG');
  const { width, height } = img.getSize(), k = Math.min(1, max / Math.max(width, height));
  return { width, height, k, data: (k < 1 ? img.resize({ width: Math.round(width * k), quality: 'best' }) : img).toPNG().toString('base64') };
}

/* ---- справка по LÖVE: описания из lua-language-server, сверенные с функциями установленного движка ---- */
let docs = null;
function load(dir) {
  if (docs?.dir === dir) return docs.list;
  const list = [], dirs = [dir, path.join(ROOT, 'assets/library')].filter(Boolean);
  for (const d of dirs) for (const f of fs.readdirSync(d, { recursive: true })) if (f.endsWith('.lua')) {
    let note = [];
    for (const line of fs.readFileSync(path.join(d, f), 'utf8').split(/\r?\n/)) {
      if (line.startsWith('---')) { note.push(line.slice(3).trim()); continue; }
      const fn = /^function ([\w.:]+)\((.*?)\)/.exec(line), cls = note.map(l => /^@(?:class|alias) (\S+)/.exec(l)?.[1]).find(Boolean), name = fn?.[1] || cls;
      if (name) list.push({ name, call: fn ? `${fn[1]}(${fn[2]})` : name, note: note.filter(l => l && !/^@(?:meta|source|class)|Open in Browser/.test(l)).map(l => l.replace(/^\|\s*/, '  ')).join('\n') });
      note = [];
    }
  }
  docs = { dir, list }; return list;
}
function lookup(query, { dir, passport }) {
  const words = query.toLowerCase().split(/[\s,()]+/).filter(Boolean); if (!words.length) throw new UserError('Напиши, что искать, например love.graphics.draw');
  const names = passport ? new Set(passport.names) : null, list = dir ? [...load(dir)] : [], known = new Set(list.map(x => x.name));
  for (const n of names || []) if (!known.has(n)) list.push({ name: n, call: n + '(…)', note: `Есть в LÖVE ${passport.version}, но описания пока нет: https://love2d.org/wiki/${n}` });
  const score = x => { const n = x.name.toLowerCase(), q = words.join('.'); if (n === q || n.replace(':', '.') === q) return 100; let s = 0; for (const w of words) { if (n.endsWith('.' + w) || n.endsWith(':' + w)) s += 12; else if (n.includes(w)) s += 8; else if (x.note.toLowerCase().includes(w)) s += 1; else return 0; } return s; };
  const hits = list.map(x => ({ x, s: score(x) })).filter(h => h.s).sort((a, b) => b.s - a.s || a.x.name.length - b.x.name.length), exact = hits.filter(h => h.s === 100);
  const show = (exact.length ? exact : hits).slice(0, 6), rest = hits.filter(h => !show.includes(h)).slice(0, 40);
  // описания в основном от LÖVE 11: чего в установленном движке нет, о том предупреждаем сразу
  const gone = n => !!names && /^love\.\w+\.\w+$/.test(n) && !names.has(n);
  if (!show.length) return `Ничего не нашлось${passport ? ` в LÖVE ${passport.version}` : ''}.`;
  return show.map(({ x }) => `${x.call}${gone(x.name) ? `\n⚠ В установленном LÖVE ${passport.version} этой функции НЕТ` : ''}\n${x.note}`).join('\n\n') + (rest.length ? `\n\nЕщё похожее: ${rest.map(h => h.x.name + (gone(h.x.name) ? ' (нет в этом движке)' : '')).join(', ')}` : '');
}
module.exports = { exec, kill, killAll, shotPath, image, lookup, setup(o) { emit = o.emit; } };
