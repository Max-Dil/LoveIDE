'use strict';
// Запуск игры внутри окна IDE.
const fs = require('fs'), path = require('path'), cp = require('child_process'), net = require('net'), os = require('os');
const { WIN, MAC, ROOT, UserError } = require('./util');
const engines = require('./engines');

const NATIVE = path.join(ROOT, 'native/bin', `${WIN ? 'win' : MAC ? 'mac' : 'linux'}-${process.arch}`), BRIDGE = path.join(ROOT, 'bridge/bridge.lua');
let emit = () => {}, nest = null, container = null, game = null, rect = null, counter = 0;

/** Гнездо — окно внутри IDE (X11 или Windows), в котором живёт игра. */
function openNest(xid) {
  closeNest();
  if (MAC) return;                    // на Mac окно игры не встраивается: игра всегда в своём окне
  const p = nest = cp.spawn(path.join(NATIVE, WIN ? 'embed.exe' : 'embed'), [String(xid)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  p.stdin.on('error', () => {});
  p.stdout.on('data', d => {
    buf += d;
    const lines = buf.split('\n'); buf = lines.pop();
    for (const l of lines) {
      const [k, ...a] = l.split(' ');
      if (k === 'container') container = a[0];
      else if (k === 'child') emit('game', { e: 'window', w: +a[0], h: +a[1] });
      else if (k === 'focus') emit('game', { e: 'focus' });
      else if (k === 'shot') shots.shift()?.(a[0] === 'ok');
    }
  });
  p.on('error', () => { nest = container = null; });
  p.on('exit', () => { if (nest === p) nest = container = null; });
}
const shots = [];
const nestCmd = s => { if (nest) nest.stdin.write(s + '\n'); };
function closeNest() { if (nest) { nest.stdin.end(); nest = container = null; } }

function setRect(r) {
  rect = r;
  nestCmd(`geom ${r.x} ${r.y} ${r.w} ${r.h}`);
  nestCmd(r.visible ? 'show' : 'hide');
  if (game) command({ c: 'panel', w: r.w, h: r.h });
}

async function start({ project, engine, opts }) {
  await stop();
  if (!fs.existsSync(path.join(project, 'main.lua'))) throw new UserError('В папке проекта нет main.lua — LÖVE нечего запускать');
  const sha = engines.hostSha(engine);
  if (!sha) throw new UserError('NO_ENGINE');
  const dir = await engines.ensure(sha, engines.HOST);
  const embedded = !opts.window && !!container;
  const id = `loveide-${process.pid}-${++counter}`, sock = WIN ? `\\\\.\\pipe\\${id}` : path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), id + '.sock');
  const env = { ...process.env };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'CHROME_DESKTOP', 'APPDIR', 'APPIMAGE', 'OWD', 'ARGV0', 'GDK_BACKEND', 'NODE_OPTIONS', '__CFBundleIdentifier']) delete env[k];
  const bridgeCfg = {
    ...opts.bridge, pw: rect?.w, ph: rect?.h,
    mode: embedded ? opts.bridge.mode : 'native',
  };
  if (WIN) {
    // SDL3 сама загружает нашу DLL и ищет её по имени в PATH: в самой переменной путь с русскими буквами не сработал бы
    const PATH = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'Path';
    env[PATH] = `${NATIVE};${env[PATH] || ''}`;
    env.SDL3_DYNAMIC_API = 'loveide_shim.dll';
  } else if (MAC) Object.assign(env, { DYLD_INSERT_LIBRARIES: path.join(NATIVE, 'shim.dylib') });
  else Object.assign(env, {
    // пути ищутся по имени: LD_PRELOAD не понимает пробелов
    LD_LIBRARY_PATH: `${dir}/lib:${NATIVE}`, LD_PRELOAD: 'shim.so',
    XDG_DATA_DIRS: `${dir}/share/:${process.env.XDG_DATA_DIRS || '/usr/local/share/:/usr/share/'}`,
    LUA_PATH: `${dir}/share/luajit-2.1/?.lua;${dir}/share/lua/5.1/?.lua;;`, LUA_CPATH: `${dir}/lib/lua/5.1/?.so;;`,
  });
  // только ASCII: os.getenv в Windows отдаёт строки не в UTF-8
  const cfg = JSON.stringify(bridgeCfg).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  Object.assign(env, { LOVEIDE_BRIDGE: BRIDGE, LOVEIDE_SOCK: sock, LOVEIDE_CFG: cfg });
  if (embedded) Object.assign(env, { LOVEIDE_PARENT: container }, !WIN && { SDL_VIDEO_DRIVER: 'x11', SDL_VIDEODRIVER: 'x11' });
  if (opts.renderer === 'opengles') env.LOVE_GRAPHICS_USE_OPENGLES = '1';
  if (opts.gfxdebug) env.LOVE_GRAPHICS_DEBUG = '1';
  for (const l of (opts.env || '').split('\n')) { const m = /^\s*([A-Za-z_]\w*)=(.*)$/.exec(l); if (m) env[m[1]] = m[2]; }

  const g = { sock, conn: null, embedded, queue: [], started: Date.now(), last: Date.now() };
  g.server = net.createServer(c => {
    g.conn = c; let buf = '';
    c.setEncoding('utf8');
    for (const m of g.queue.splice(0)) c.write(m);
    c.on('error', () => {});
    c.on('data', d => {
      buf += d;
      const lines = buf.split('\n'); buf = lines.pop();
      g.last = Date.now();
      for (const l of lines) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.e === 'mode' && g.embedded) nestCmd(`mode ${m.mode}`);
        if (game === g) emit('game', m);
      }
    });
  });
  await new Promise((ok, bad) => g.server.listen(sock, ok).on('error', bad));

  const args = [];
  if (opts.renderer && opts.renderer !== 'auto') args.push('--renderers', opts.renderer === 'opengles' ? 'opengl' : opts.renderer);
  args.push(project, ...splitArgs(opts.args || ''));
  g.proc = cp.spawn(WIN || MAC ? engines.exe(dir) : path.join(dir, 'bin/love'), args, { cwd: project, env, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
  game = g;
  for (const [s, level] of [[g.proc.stdout, 'out'], [g.proc.stderr, 'err']]) {
    let b = '';
    s.setEncoding('utf8');
    s.on('data', d => {
      b += d;
      const lines = b.split(/\r?\n/); b = lines.pop().slice(-20000);
      if (lines.length) emit('game', { e: 'out', level, text: lines.join('\n') });
    });
    s.on('end', () => { if (b) emit('game', { e: 'out', level, text: b }); });
  }
  const finish = (code, signal, err) => {
    if (g.finished) return;
    g.finished = true;
    g.server.close(); g.conn?.destroy();
    if (!WIN) fs.rmSync(sock, { force: true });
    if (game === g) game = null;
    emit('game', { e: 'exit', code, signal, err, stopped: !!g.stopping, ms: Date.now() - g.started });
    g.done?.();
  };
  g.proc.on('error', e => finish(null, null, e.message));
  g.proc.on('close', (c, s) => finish(c, s));
  return { sha, embedded, pid: g.proc.pid };
}
/** Закрыть игру вместе со всем, что она запустила. */
function kill(g, signal) {
  if (WIN) cp.spawn('taskkill', ['/pid', String(g.proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => g.proc.kill());
  else try { process.kill(-g.proc.pid, signal); } catch { /* уже закрыта */ }
}
function splitArgs(s) { return [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3]); }

function command(m) {
  if (!game) return;
  const s = JSON.stringify(m) + '\n';
  if (game.conn) game.conn.write(s); else game.queue.push(s);
}
function stop() {
  const g = game;
  if (!g || g.finished) return Promise.resolve();
  g.stopping = true;
  return new Promise(ok => {
    g.done = ok;
    command({ c: 'quit' });
    setTimeout(() => { if (!g.finished) kill(g, 'SIGTERM'); }, 1500);
    setTimeout(() => { if (!g.finished) kill(g, 'SIGKILL'); }, 2300);
  });
}
function killNow() { if (game) kill(game, 'SIGKILL'); }

module.exports = {
  start, stop, command, openNest, closeNest, setRect, killNow,
  focus: on => nestCmd(on ? 'focus' : 'blur'),
  shot: file => new Promise(ok => { shots.push(ok); nestCmd('shot ' + file); }),
  running: () => !!game,
  setup(o) { emit = o.emit; },
};
