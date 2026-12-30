'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const DATA = process.env.LOVEIDE_DATA || (WIN ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'LoveIDE')
  : MAC ? path.join(os.homedir(), 'Library/Application Support/LoveIDE') : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'loveide'));
// в собранной IDE программы нельзя запускать из архива asar — они лежат рядом, в app.asar.unpacked
const ROOT = path.join(__dirname, '..').replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked');
fs.mkdirSync(DATA, { recursive: true });
// программы, запущенные из Finder, получают куцый PATH без Homebrew: docker, gh и adb иначе не найти
if (MAC) process.env.PATH = [...new Set(['/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH || '/usr/bin:/bin').split(':')])].join(':');

class UserError extends Error {}

/** Интерфейс и игра знают только пути через «/»; Windows такие тоже понимает. Диск всегда большой буквой. */
const slash = p => WIN && typeof p === 'string' ? p.replaceAll('\\', '/').replace(/^[a-z]:/, d => d.toUpperCase()) : p;
/** Переименовать. В Windows антивирус может на мгновение придержать только что записанный файл. */
function move(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); }
    catch (e) { if (!WIN || i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 + i * 15);
  }
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function writeAtomic(file, data, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data, mode ? { mode } : undefined);
  try { move(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
}
function which(name) {
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const p = path.join(d, WIN ? name + '.exe' : name);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch { /* дальше */ }
  }
  return null;
}
/** Тихо выполнить программу; при ошибке показать конец её вывода. */
function run(cmd, args, opts = {}) {
  return new Promise((ok, bad) => {
    const p = cp.spawn(cmd, args.map(String), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...opts });
    const out = []; let log = '';
    if (opts.onStart) opts.onStart(p);
    const add = d => { log = (log + d).slice(-6000); if (opts.onLog) opts.onLog(String(d)); };
    p.stdout.on('data', d => { out.push(d); add(d); });
    p.stderr.on('data', add);
    p.on('error', e => bad(new UserError(`Не запускается ${cmd}: ${e.message}`)));
    p.on('close', code => code === 0 ? ok(Buffer.concat(out))
      : bad(new UserError(`${path.basename(cmd)} завершился с ошибкой (${code}):\n${log.slice(-2500)}`)));
  });
}
/** Скачать с показом хода. onProgress(получено, всего) */
async function download(url, { onProgress, sha, headers, signal } = {}) {
  let r;
  try { r = await fetch(url, { headers: { 'User-Agent': 'LoveIDE', ...headers }, signal, redirect: 'follow' }); }
  catch (e) { throw new UserError(`Нет связи с ${new URL(url).host}: ${e.cause?.code || e.message}`); }
  if (!r.ok) throw new UserError(`${new URL(url).host} ответил ошибкой ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0, parts = [];
  let got = 0;
  try {
    for await (const c of r.body) { parts.push(Buffer.from(c)); got += c.length; onProgress?.(got, total); }
  } catch (e) { throw new UserError(`Скачивание оборвалось: ${e.message}`); }
  const data = Buffer.concat(parts);
  if (sha && sha256(data) !== sha) throw new UserError('Контрольная сумма скачанного файла не сошлась, файл не использую');
  return data;
}
module.exports = { WIN, MAC, slash, move, DATA, ROOT, UserError, sha256, writeAtomic, readJson, which, run, download };
