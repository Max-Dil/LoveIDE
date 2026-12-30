'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), cp = require('child_process');
const { shell } = require('electron');
const { WIN, MAC, slash, UserError, writeAtomic, which } = require('./util');

const SKIP = new Set(['.git', 'node_modules', '.svn', '.hg']);
const BINARY = /\.(png|jpe?g|gif|webp|bmp|tga|dds|ktx|astc|ogg|mp3|wav|flac|ttf|otf|woff2?|love|zip|exe|dll|so|apk|appimage|gz|7z|rar|bin|ico|icns|mp4|webm|ogv|blend|glb|kra|psd|aseprite|xm|mod|it|s3m|pdf)$/i;
let watcher = null, watched = null, pending = new Set(), timer = null;

const nameOk = n => {
  if (!n || n === '.' || n === '..' || /[/\0]/.test(n)) throw new UserError('Такое имя файла недопустимо');
  if (WIN && (/[<>:"\\|?*\x01-\x1f]|[. ]$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n))) throw new UserError(`Windows не разрешает имя «${n}»`);
  return n;
};

async function list(dir) {
  const items = await fsp.readdir(dir, { withFileTypes: true }), out = [];
  for (const d of items) {
    if (SKIP.has(d.name)) continue;
    let isDir = d.isDirectory();
    if (d.isSymbolicLink()) try { isDir = (await fsp.stat(path.join(dir, d.name))).isDirectory(); } catch { /* битая ссылка */ }
    out.push({ name: d.name, dir: isDir });
  }
  return out.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, 'ru', { numeric: true, sensitivity: 'base' }));
}
async function read(file) {
  const st = await fsp.stat(file);
  if (BINARY.test(file)) return { binary: true, size: st.size };
  if (st.size > 20e6) return { binary: true, size: st.size, big: true };
  const b = await fsp.readFile(file);
  if (b.subarray(0, 8000).includes(0)) return { binary: true, size: st.size };
  return { text: b.toString('utf8'), mtime: st.mtimeMs, size: st.size };
}
async function write(file, text, mtime) {
  // файл мог изменить кто-то другой: молча затирать чужую правку нельзя
  if (mtime) { let st; try { st = await fsp.stat(file); } catch { /* удалён — создадим */ } if (st && Math.abs(st.mtimeMs - mtime) > 1) return { conflict: true }; }
  const real = fs.existsSync(file) ? fs.realpathSync(file) : file, mode = fs.existsSync(real) ? fs.statSync(real).mode & 0o777 : undefined;
  writeAtomic(real, text, mode);
  if (mode) fs.chmodSync(real, mode);
  return { mtime: (await fsp.stat(file)).mtimeMs };
}
async function create(dir, name, isDir) {
  // «папка/файл.lua» создаёт и папку
  const parts = name.split(WIN ? /[/\\]/ : '/').filter(Boolean).map(nameOk);
  if (!parts.length) throw new UserError('Введи имя');
  const p = path.join(dir, ...parts);
  if (fs.existsSync(p)) throw new UserError(`«${name}» уже есть`);
  if (isDir) await fsp.mkdir(p, { recursive: true });
  else { await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, '', { flag: 'wx' }); }
  return slash(p);
}
async function rename(from, name) {
  const to = path.join(path.dirname(from), nameOk(name));
  // в Windows «Main.lua» и «main.lua» — один файл, но сменить регистр можно
  const same = (WIN || MAC) && slash(to).toLowerCase() === slash(from).toLowerCase();
  if (to !== from && !same && fs.existsSync(to)) throw new UserError(`«${name}» уже есть`);
  await fsp.rename(from, to);
  return slash(to);
}
/** Переместить или скопировать точно на новое место. Чужой файл не затираем. */
async function place(from, to, copy) {
  if (slash(to) === slash(from) || slash(to).startsWith(slash(from) + '/')) throw new UserError('Нельзя поместить папку в саму себя');
  if (fs.existsSync(to)) throw new UserError(`«${slash(to)}» уже есть`);
  nameOk(path.basename(to));
  await fsp.mkdir(path.dirname(to), { recursive: true });
  if (copy) await fsp.cp(from, to, { recursive: true }); else await fsp.rename(from, to);
  return slash(to);
}
function freeName(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}
async function transfer(files, dir, move) {
  const out = [];
  dir = slash(dir);
  for (const f of files.map(slash)) {
    if (dir === f || dir.startsWith(f + '/')) throw new UserError('Нельзя поместить папку в саму себя');
    if (move && slash(path.dirname(f)) === dir) continue;
    const to = freeName(dir, path.basename(f));
    if (move) await fsp.rename(f, to).catch(async e => { if (e.code !== 'EXDEV') throw e; await fsp.cp(f, to, { recursive: true }); await fsp.rm(f, { recursive: true }); });
    else await fsp.cp(f, to, { recursive: true });
    out.push(slash(to));
  }
  return out;
}
const trash = async f => { await shell.trashItem(path.normalize(f)); };

async function walk(root, limit = 20000) {
  const out = [];
  const go = async (dir, rel, depth) => {
    if (depth > 12 || out.length >= limit) return;
    let items; try { items = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const d of items) {
      if (SKIP.has(d.name) || d.name === 'builds' && !rel) continue;
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) await go(path.join(dir, d.name), r, depth + 1); else if (out.length < limit) out.push(r);
    }
  };
  await go(root, '', 0);
  return out;
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matcher({ query, regex, word, cased }) {
  let src = regex ? query : esc(query);
  if (word) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(src, 'gu' + (cased ? '' : 'i')); } catch (e) { throw new UserError('Ошибка в регулярном выражении: ' + e.message); }
}
async function search(root, q) {
  const re = matcher(q), files = await walk(root), inc = (q.include || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(g => new RegExp('(^|/)' + g.split('*').map(esc).join('.*') + '$', 'i'));
  const out = []; let total = 0;
  for (const f of files) {
    if (BINARY.test(f) || inc.length && !inc.some(r => r.test(f))) continue;
    let r; try { r = await read(path.join(root, f)); } catch { continue; }
    if (r.binary || r.size > 3e6) continue;
    const hits = [];
    r.text.split('\n').forEach((line, i) => {
      if (total > 5000) return;
      re.lastIndex = 0;
      for (let m; (m = re.exec(line)) && hits.length < 500;) {
        if (!m[0]) { re.lastIndex++; continue; }
        const from = Math.max(0, m.index - 40);
        hits.push({ line: i + 1, col: m.index + 1, len: m[0].length, text: line.slice(from, from + 220), at: m.index - from }); total++;
      }
    });
    if (hits.length) out.push({ file: f, hits });
    if (total > 5000) break;
  }
  return { files: out, total, cut: total > 5000 };
}
async function replaceAll(root, q, to, only) {
  const re = matcher(q); let n = 0; const changed = [];
  for (const f of only) {
    const p = path.join(root, f), r = await read(p);
    if (r.binary) continue;
    const text = r.text.replace(re, (...m) => { n++; return q.regex ? m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), to) : to; });
    if (text !== r.text) { await write(p, text); changed.push(slash(p)); }
  }
  return { n, changed };
}

/** Следить за папкой проекта, чтобы дерево и открытые файлы обновлялись сами. */
function watch(root, emit) {
  if (watcher) { watcher.close(); watcher = null; }
  watched = root;
  if (!root) return;
  try {
    watcher = fs.watch(root, { recursive: true }, (_, raw) => {
      const name = raw && (WIN ? raw.replaceAll('\\', '/') : raw);
      if (!name || /(^|\/)(\.git|node_modules)(\/|$)/.test(name) && !/^\.git\/(HEAD|index)$/.test(name) || name.endsWith('.tmp')) return;
      pending.add(name);
      clearTimeout(timer);
      timer = setTimeout(() => { const l = [...pending].slice(0, 500); pending = new Set(); if (watched === root) emit('fs', l); }, 120);
    });
    watcher.on('error', () => {});
  } catch { /* без слежения: дерево обновится по кнопке */ }
}
function git(root) {
  return new Promise(ok => {
    if (!which('git')) return ok(null);
    // проект может быть папкой внутри большого репозитория, а пути git даёт от его корня
    cp.execFile('git', ['-C', root, 'rev-parse', '--show-prefix'], { timeout: 8000, windowsHide: true }, (no, pre) => no ? ok(null) : cp.execFile('git', ['-C', root, '--no-optional-locks', 'status', '--porcelain', '-b', '-z', '--', '.'], { maxBuffer: 8e6, timeout: 8000, windowsHide: true }, (e, out) => {
      if (e) return ok(null);
      const prefix = pre.replace(/\n$/, ''), rows = out.split('\0'), files = {}; let all = false;
      const branch = rows.shift().replace(/^## /, '').replace(/^No commits yet on /, '').split('...')[0];
      for (let i = 0; i < rows.length; i++) { const r = rows[i]; if (!r) continue; const s = r.slice(0, 2); const f = r.slice(3); if (prefix && prefix.startsWith(f)) { all = true; continue; } files[f.slice(prefix.length)] = s.includes('?') ? 'new' : s.includes('D') ? 'del' : 'mod'; if (/[RC]/.test(s)) i++; }
      ok({ branch, files, all });
    }));
  });
}
module.exports = { nameOk, list, read, write, create, rename, place, transfer, trash, walk, search, replaceAll, watch, git };
