'use strict';
// Мост к lua-language-server: подсказки, ошибки, переходы по коду.
const cp = require('child_process'), path = require('path');
const { DATA, slash } = require('./util');
const engines = require('./engines');
let proc = null, emit = () => {};

/** Описания функций LÖVE, которые идут вместе с языковым сервером. */
function loveDir(exe) {
  const real = require('fs').realpathSync(exe), dir = path.dirname(path.dirname(real));
  return [path.join(dir, 'meta/3rd/love2d/library'), '/usr/lib/lua-language-server/meta/3rd/love2d/library', '/usr/share/lua-language-server/meta/3rd/love2d/library'].find(d => require('fs').existsSync(d));
}
const library = async () => { const exe = await engines.luaServer(false); return exe ? loveDir(exe) : null; };
async function start(install) {
  stop();
  const exe = await engines.luaServer(install);
  if (!exe) return { missing: true };
  const p = proc = cp.spawn(exe, [`--logpath=${path.join(DATA, 'lua-ls/log')}`, `--metapath=${path.join(DATA, 'lua-ls/meta')}`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let buf = Buffer.alloc(0);
  p.stdin.on('error', () => {});
  p.stdout.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const i = buf.indexOf('\r\n\r\n');
      if (i < 0) return;
      const n = Number(/content-length: *(\d+)/i.exec(buf.toString('latin1', 0, i))?.[1]);
      if (buf.length < i + 4 + n) return;
      const body = buf.toString('utf8', i + 4, i + 4 + n);
      buf = buf.subarray(i + 4 + n);
      if (proc === p) try { emit('lsp', JSON.parse(body)); } catch { /* пропускаем мусор */ }
    }
  });
  p.on('error', () => {});
  p.on('exit', () => { if (proc === p) { proc = null; emit('lsp', { exit: true }); } });
  return { ok: true, love: slash(loveDir(exe)) };
}
function send(m) {
  if (!proc) return;
  const b = Buffer.from(JSON.stringify(m));
  proc.stdin.write(`Content-Length: ${b.length}\r\n\r\n`); proc.stdin.write(b);
}
function stop() { const p = proc; proc = null; if (p) p.kill(); }
module.exports = { library, start, send, stop, setup(o) { emit = o.emit; } };
