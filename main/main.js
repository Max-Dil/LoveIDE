'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu, protocol, net } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), { pathToFileURL } = require('url');

// AppImage подсовывает свои папки в пути поиска: играм и терминалу они ни к чему
if (process.env.APPDIR) for (const k of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
  const v = (process.env[k] || '').split(':').filter(d => d && !d.startsWith(process.env.APPDIR)).join(':');
  if (v) process.env[k] = v; else delete process.env[k];
}
// Игра встраивается через X11, на Wayland его даёт XWayland. Выбрать его можно только ключом при запуске.
if (process.platform === 'linux' && !process.argv.some(a => a.startsWith('--ozone-platform=')) && process.env.WAYLAND_DISPLAY && process.env.DISPLAY && !process.env.LOVEIDE_RELAUNCHED) {
  // app.relaunch тут не годится: из AppImage второй запуск молча не появляется
  require('child_process').spawn(process.env.APPIMAGE || process.execPath, [...process.argv.slice(1), '--ozone-platform=x11'], { detached: true, stdio: 'inherit', env: { ...process.env, LOVEIDE_RELAUNCHED: '1' } });
  process.exit(0);
}
const { WIN, MAC, slash, DATA, ROOT, UserError, readJson, writeAtomic, which } = require('./util');
const engines = require('./engines'), game = require('./game'), files = require('./files'), lsp = require('./lsp'), builder = require('./build'), love = require('./api'), mcp = require('./mcp'), agent = require('./agent');
const pty = require('node-pty');

app.setName('LoveIDE');
app.setPath('userData', path.join(DATA, 'electron'));
if (process.platform === 'linux') app.setDesktopName('loveide.desktop');
if (WIN) app.setAppUserModelId('org.loveide.app');
if (MAC) app.dock?.setIcon(path.join(ROOT, 'assets/logo.png'));
protocol.registerSchemesAsPrivileged([{ scheme: 'proj', privileges: { stream: true, supportFetchAPI: true, corsEnabled: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

const SETTINGS = path.join(DATA, 'settings.json'), STATE = path.join(DATA, 'state.json');
let settings = readJson(SETTINGS, {}), state = readJson(STATE, { recent: [], sessions: {} }), win = null, root = null, closing = false;
const emit = (name, data) => { if (win && !win.isDestroyed()) win.webContents.send('ev', name, data); };
const saveState = () => writeAtomic(STATE, JSON.stringify(state));

for (const m of [game, lsp, agent]) m.setup({ emit });
mcp.setup({ emit, info: { name: 'loveide', title: 'LoveIDE', version: app.getVersion() } });
engines.setup({ token: () => settings.githubToken || '', progress: p => emit('progress', p) });

function createWindow() {
  const b = state.bounds || {}, area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: b.width || Math.min(1560, area.width - 60), height: b.height || Math.min(960, area.height - 40), x: b.x, y: b.y,
    minWidth: 900, minHeight: 560, frame: false, show: false, backgroundColor: '#110d24', title: 'LoveIDE', icon: path.join(ROOT, 'assets/logo.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  // на Mac без меню не работают копирование и вставка, а Cmd+Q должен закрывать окно так же, как крестик
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([
    { label: 'LoveIDE', submenu: [{ label: 'Выйти из LoveIDE', accelerator: 'Command+Q', click: () => win?.close() }] },
    { label: 'Правка', submenu: [{ role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' }, { role: 'selectAll', label: 'Выделить всё' }] },
  ]) : null);
  win.loadFile(path.join(__dirname, '../ui/dist/index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('render-process-gone', (_, d) => { game.killNow(); if (d.reason !== 'clean-exit') win.reload(); });
  win.once('ready-to-show', () => { if (b.max) win.maximize(); win.show(); });
  // после перезагрузки страницы старые терминалы и игра уже никому не нужны
  win.webContents.on('did-start-loading', () => { game.stop(); mcp.drop(); agent.killAll(); for (const t of terms.values()) t.kill(); terms.clear(); });
  win.webContents.on('did-finish-load', () => game.openNest(xid()));
  const wstate = () => emit('win', { max: win.isMaximized(), full: win.isFullScreen() });
  for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(e, wstate);
  win.on('focus', () => emit('winfocus', true)); win.on('blur', () => emit('winfocus', false));
  win.on('close', e => {
    if (!win.isFullScreen()) { state.bounds = { ...(win.isMaximized() ? state.bounds : win.getBounds()), max: win.isMaximized() }; saveState(); }
    if (!closing) { e.preventDefault(); emit('close-request'); }
  });
  win.on('closed', () => { win = null; });
}
const xid = () => MAC ? 0 : win.getNativeWindowHandle().readUInt32LE(0);

const terms = new Map(); let termId = 0;
function termEnv() {
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'LoveIDE' };
  for (const k of ['ELECTRON_RUN_AS_NODE', 'CHROME_DESKTOP', 'APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'LOVEIDE_RELAUNCHED', 'NODE_OPTIONS']) delete env[k];
  const sha = engines.hostSha();
  // в Windows переменная называется Path, а второй PATH рядом с ней всё бы запутал
  const PATH = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
  if (sha) env[PATH] = `${engines.loveCommand(sha)}${path.delimiter}${env[PATH]}`;
  return env;
}
const HOME = slash(os.homedir());
const inHome = p => { const f = slash(p); return f === HOME ? '~' : f.startsWith(HOME + '/') ? '~' + f.slice(HOME.length) : f; };
const realDir = d => slash(WIN ? fs.realpathSync.native(d) : fs.realpathSync(d));

const api = {
  boot: () => ({
    settings, recent: state.recent.filter(r => fs.existsSync(r.path)), last: state.last && fs.existsSync(state.last) ? state.last : null, open: argProject(), home: HOME, win: WIN, mac: MAC, host: engines.HOST,
    version: app.getVersion(), shell: loginShell(), tools: { gh: !!which('gh'), docker: !!which('docker'), adb: !!which('adb') }, targets: builder.TARGETS, data: slash(DATA), keys: slash(builder.KEYS),
    android: require('./android').catalog,
    templates: readJson(path.join(ROOT, 'templates/index.json'), []),
  }),
  settings: s => { settings = s; writeAtomic(SETTINGS, JSON.stringify(s, null, 2), 0o600); },

  async openProject(dir) {
    if (!fs.statSync(dir).isDirectory()) throw new UserError('Это не папка');
    root = realDir(dir); state.last = root;
    state.recent = [{ path: root, name: path.basename(root), at: Date.now() }, ...state.recent.filter(r => r.path !== root)].slice(0, 12);
    saveState(); files.watch(root, emit);
    return { root, name: path.basename(root), short: inHome(root), config: builder.config(root), session: state.sessions[root] || null, hasMain: fs.existsSync(path.join(root, 'main.lua')) };
  },
  closeProject: async () => { await game.stop(); root = null; state.last = null; files.watch(null); saveState(); },
  forget: p => { state.recent = state.recent.filter(r => r.path !== p); saveState(); return state.recent; },
  session: s => { if (root) { state.sessions[root] = s; saveState(); } },
  async pickFolder(title) { const r = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : slash(r.filePaths[0]); },
  async pickFile(title, extensions) { const r = await dialog.showOpenDialog(win, { title, defaultPath: root ? path.normalize(root) : undefined, properties: ['openFile'], filters: extensions ? [{ name: title, extensions }] : [] }); return r.canceled ? null : slash(r.filePaths[0]); },
  createProject({ dir, name, template }) {
    if (!name || /[/\0]/.test(name) || name.startsWith('.')) throw new UserError('Введи другое имя проекта');
    files.nameOk(name);
    const src = path.join(ROOT, 'templates', path.basename(template)), to = path.join(dir, name);
    if (fs.existsSync(to) && fs.readdirSync(to).length) throw new UserError(`Папка «${slash(to)}» уже есть, и она не пустая`);
    fs.cpSync(src, to, { recursive: true });
    for (const f of ['conf.lua']) { const p = path.join(to, f); if (fs.existsSync(p)) fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('%NAME%', name.replace(/["\\]/g, '')).replaceAll('%ID%', builder.config(to).name.toLowerCase())); }
    builder.saveConfig(to, { title: name });
    return slash(to);
  },

  list: files.list, read: files.read, write: files.write, create: files.create, rename: files.rename, place: files.place, transfer: files.transfer, trash: files.trash,
  walk: () => files.walk(root), search: q => files.search(root, q), replaceAll: (q, to, only) => files.replaceAll(root, q, to, only), git: () => root ? files.git(root) : null,
  exists: f => fs.existsSync(f), reveal: f => shell.showItemInFolder(path.normalize(f)), openPath: f => shell.openPath(path.normalize(f)), external: u => { if (/^https:\/\//.test(u)) shell.openExternal(u); },

  config: () => builder.config(root), saveConfig: p => builder.saveConfig(root, p),
  build: t => builder.build(root, t, m => emit('build', m)), installApk: f => builder.installApk(root, f),

  engines: () => ({ installed: engines.installed(), remote: readJson(path.join(engines.DIR, 'remote.json'), null), ia32: { 'linux-ia32': engines.info32('linux-ia32')?.sha, 'win-ia32': engines.info32('win-ia32')?.sha }, host: engines.HOST }),
  checkEngines: () => engines.remote(), installEngine: (sha, target) => engines.ensure(sha, target || engines.HOST).then(() => true), removeEngine: s => engines.remove(s),
  build32: (t, sha) => engines.build32(t, sha, l => emit('build32', l)).then(() => true),
  async passport() { const sha = engines.hostSha(root && builder.config(root).engine); return sha ? love.passport(sha) : null; },

  run: o => game.start({ project: root, engine: builder.config(root).engine, opts: o }), stop: () => game.stop(), game: m => game.command(m),
  rect: r => game.setRect(r), focusGame: on => game.focus(on),
  shotPath: () => { const d = path.join(app.getPath('pictures'), 'LoveIDE'); fs.mkdirSync(d, { recursive: true }); return slash(path.join(d, `${path.basename(root)} ${new Date().toLocaleString('sv').replace(/:/g, '-')}.png`)); },

  termNew({ cols, rows, shell: sh, cwd }) {
    const id = ++termId, p = pty.spawn(sh || settings.shell || loginShell(), [], { name: 'xterm-256color', cols, rows, cwd: cwd || root || os.homedir(), env: termEnv() });
    terms.set(id, p);
    p.onData(d => emit('term', { id, d })); p.onExit(({ exitCode }) => { terms.delete(id); emit('term', { id, exit: exitCode }); });
    return { id, title: WIN ? path.basename(sh || settings.shell || loginShell(), '.exe') : path.basename(p.process || sh || loginShell()) };
  },
  termWrite: (id, d) => terms.get(id)?.write(d), termSize: (id, c, r) => { try { terms.get(id)?.resize(Math.max(2, c), Math.max(1, r)); } catch { /* уже закрыт */ } }, termKill: id => terms.get(id)?.kill(),

  async lspStart(install) {
    const r = await lsp.start(install);
    if (r.ok) {
      const libs = r.love ? [r.love] : [];
      try { const sha = engines.hostSha(root && builder.config(root).engine); if (sha) { const p = await love.passport(sha), s = love.supplement(p, r.love); libs.push(s.library); r.version = p.version; r.fresh = s.fresh; } } catch { /* подсказки будут общими */ }
      r.libs = [...libs, slash(path.join(ROOT, 'assets/library'))];
    }
    return r;
  },
  lsp: m => lsp.send(m),

  // пока агентам разрешено работать, свёрнутое окно не должно засыпать
  mcpSet: (on, port) => { win.webContents.setBackgroundThrottling(!on); return mcp.set(on, port); }, mcpRenew: () => mcp.renew(), mcpReply: (id, r) => mcp.answer(id, r),
  exec: (command, cwd) => agent.exec({ command, cwd: cwd || root || os.homedir(), env: termEnv() }), execKill: id => agent.kill(id),
  shotTemp: () => agent.shotPath(), image: (f, o) => agent.image(f, o),
  async loveDocs(q) { let p = null; try { p = await api.passport(); } catch { /* без сверки с движком */ } return agent.lookup(q, { dir: await lsp.library(), passport: p }); },

  win(a) { if (a === 'min') win.minimize(); else if (a === 'max') win.isMaximized() ? win.unmaximize() : win.maximize(); else if (a === 'close') win.close(); else if (a === 'full') win.setFullScreen(true); else if (a === 'unfull') win.setFullScreen(false); },
  zoom: z => win.webContents.setZoomFactor(z),
  async quit() { closing = true; await game.stop(); app.quit(); },
};
function loginShell() {
  // PowerShell 7, если он стоит, иначе тот, что есть в любой Windows
  if (WIN) return which('pwsh') || path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  try { return os.userInfo().shell || process.env.SHELL || '/bin/sh'; } catch { return process.env.SHELL || '/bin/sh'; }
}
function argProject(argv = process.argv) {
  const a = argv.slice(1).filter(x => !x.startsWith('-') && path.resolve(x) !== path.resolve(ROOT) && !x.endsWith('.js') && !x.endsWith('.asar')).pop();
  if (!a) return null;
  try { const p = path.resolve(a); return slash(fs.statSync(p).isDirectory() ? p : path.dirname(p)); } catch { return null; }
}
ipcMain.on('call', async (e, id, name, args) => {
  const ret = r => { if (!e.sender.isDestroyed()) e.sender.send('ret', id, r); };
  if (e.sender !== win?.webContents || !Object.hasOwn(api, name)) return ret({ error: 'Неизвестная команда' });
  try { ret({ ok: await api[name](...args) }); }
  catch (x) { if (!(x instanceof UserError) && !x.code) console.error(x); ret({ error: friendly(x) }); }
});
function friendly(x) {
  const m = { ENOENT: 'Файл или папка не найдены', EACCES: 'Нет прав доступа', EPERM: 'Нет прав доступа', ENOSPC: 'На диске закончилось место', EEXIST: 'Такой файл уже есть', EISDIR: 'Это папка', EROFS: 'Диск только для чтения' }[x.code];
  return m ? `${m}${x.path ? `: ${inHome(x.path)}` : ''}` : x.message;
}
app.on('second-instance', (_, argv) => { if (!win) return; if (win.isMinimized()) win.restore(); win.focus(); const p = argProject(argv); if (p) emit('open-project', p); });
app.whenReady().then(() => {
  // картинки, звуки и шрифты проекта для просмотра в редакторе
  protocol.handle('proj', async r => {
    const f = decodeURIComponent(new URL(r.url).pathname).replace(WIN ? /^\/(?=[A-Za-z]:)/ : /^$/, '');
    if (!root || !slash(path.resolve(f)).startsWith(root + '/')) return new Response('', { status: 403 });
    return net.fetch(pathToFileURL(f).href, { headers: r.headers });
  });
  createWindow();
  if (process.env.LOVEIDE_TEST) require(process.env.LOVEIDE_TEST)({ win, game, api, emit });
});
app.on('window-all-closed', () => { game.killNow(); game.closeNest(); lsp.stop(); agent.killAll(); mcp.set(false); for (const t of terms.values()) t.kill(); app.quit(); });
process.on('uncaughtException', e => { console.error(e); });
