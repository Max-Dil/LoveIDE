'use strict';
// Сборка игры под все платформы. Всё нужное IDE скачивает сама, Android SDK и Xcode не требуются.
const fs = require('fs'), path = require('path'), os = require('os');
const { nativeImage } = require('electron');
const { WIN, MAC, ROOT, UserError, sha256, writeAtomic, readJson, which, run, move, slash } = require('./util');
const { readZip, writeZip } = require('./zip');
const { readSquash, writeSquash } = require('./squashfs');
const engines = require('./engines'), android = require('./android');
const { signApk, KEYS } = require('./apksign');

const CONFIG = 'loveide.json';
const TARGETS = ['love', 'linux-x64', 'linux-arm64', 'linux-ia32', 'win-x64', 'win-arm64', 'win-ia32', 'macos', 'android'];
const LINUX = { 'linux-x64': ['x86_64', 'stub-x64'], 'linux-arm64': ['aarch64', 'stub-arm64'], 'linux-ia32': ['i686', 'stub-ia32'] };
const DEFAULTS = { name: '', title: '', version: '1.0.0', author: '', package: '', icon: '', orientation: 'landscape', exclude: ['*.md', '*.kra', '*.psd', '*.aseprite'], androidAsk: 'start', engine: 'latest', out: 'builds' };

const TRANSLIT = Object.fromEntries('а-a б-b в-v г-g д-d е-e ё-e ж-zh з-z и-i й-y к-k л-l м-m н-n о-o п-p р-r с-s т-t у-u ф-f х-h ц-ts ч-ch ш-sh щ-sch ъ- ы-y ь- э-e ю-yu я-ya'.split(' ').map(s => s.split('-')));
const latin = s => [...s].map(c => { const l = c.toLowerCase(), t = TRANSLIT[l]; return t === undefined ? c : c === l ? t : t.charAt(0).toUpperCase() + t.slice(1); }).join('').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

function config(project) {
  const c = { ...DEFAULTS, ...readJson(path.join(project, CONFIG), {}) };
  c.androidPermissions = android.fromConfig(c);
  c.title ||= path.basename(project);
  c.name = latin(c.name || c.title) || 'Game';
  c.package ||= `org.loveide.${c.name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'game'}`.replace(/\.(\d)/g, '.g$1');
  return c;
}
function saveConfig(project, patch) {
  const f = path.join(project, CONFIG), old = readJson(f, null);
  if (!old && fs.existsSync(f)) throw new UserError(`${CONFIG} повреждён, исправь его или удали`);
  const next = { ...DEFAULTS, ...old, ...patch };
  if (next.androidPermissions) delete next.permissions;      // старый вид настройки
  writeAtomic(f, JSON.stringify(next, null, 2) + '\n');
  return config(project);
}
function check(c) {
  if (!/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(c.package)) throw new UserError(`Имя пакета Android «${c.package}» неверное. Пример: org.mygame.app`);
  if (!/^\d+(\.\d+){0,3}$/.test(c.version)) throw new UserError(`Версия «${c.version}» неверная. Пример: 1.0.2`);
  android.check(c.androidPermissions);
  const out = path.normalize(c.out);
  if (!c.out || path.isAbsolute(out) || out.startsWith('..') || out === '.') throw new UserError('Папка для сборок должна быть внутри проекта, например builds');
}

const glob = g => new RegExp('^' + g.split('').map(ch => ch === '*' ? '[^/]*' : ch === '?' ? '[^/]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('') + '$');
function gameFiles(project, c) {
  const skip = c.exclude.filter(Boolean).map(g => [glob(g.replace(/\/$/, '')), g.includes('/')]), out = [], seen = new Set();
  const walk = (dir, rel) => {
    const real = fs.realpathSync(dir);
    if (seen.has(real)) return;                 // ссылка на саму себя
    seen.add(real);
    for (const n of fs.readdirSync(dir).sort()) {
      const r = rel ? `${rel}/${n}` : n, f = path.join(dir, n);
      if (n.startsWith('.') || r === CONFIG || r === slash(path.normalize(c.out)).replace(/\/$/, '')) continue;
      if (skip.some(([re, full]) => re.test(full ? r : n))) continue;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (st.isDirectory()) walk(f, r);
      else if (st.isFile()) out.push({ name: r, data: fs.readFileSync(f), store: /\.(ogg|mp3|png|jpe?g|zip|love)$/i.test(n) });
    }
  };
  walk(project, '');
  if (!out.some(f => f.name === 'main.lua')) throw new UserError('В проекте нет main.lua');
  return out;
}

/* ---- иконки ---- */
function loadIcon(project, c) {
  const f = c.icon ? path.resolve(project, c.icon) : path.join(ROOT, 'assets/game-icon.png');
  const img = nativeImage.createFromPath(f);
  if (img.isEmpty()) throw new UserError(`Не открывается иконка ${c.icon || f}: нужен файл PNG или JPG`);
  return img;
}
const png = (img, s) => img.resize({ width: s, height: s, quality: 'best' }).toPNG();
function icns(img) {
  const parts = [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]].map(([t, s]) => {
    const d = png(img, s), h = Buffer.alloc(8); h.write(t, 'latin1'); h.writeUInt32BE(d.length + 8, 4); return Buffer.concat([h, d]);
  });
  const h = Buffer.alloc(8); h.write('icns', 'latin1'); h.writeUInt32BE(8 + parts.reduce((a, b) => a + b.length, 0), 4);
  return Buffer.concat([h, ...parts]);
}

/* ---- цели ---- */
async function buildWin(ctx, target) {
  const { c, love, icon } = ctx;
  const dir = target === 'win-ia32' ? await ctx.engine32(target) : await engines.ensure(ctx.sha, target);
  const R = await import('resedit');
  const exe = R.NtExecutable.from(fs.readFileSync(path.join(dir, 'love.exe')), { ignoreCert: true });
  const res = R.NtExecutableResource.from(exe);
  const sizes = [256, 128, 64, 48, 32, 16];
  const groups = R.Resource.IconGroupEntry.fromEntries(res.entries);
  R.Resource.IconGroupEntry.replaceIconsForResource(res.entries, groups[0]?.id ?? 1, groups[0]?.lang ?? 1033,
    sizes.map(s => { const d = png(icon, s); return R.Data.RawIconItem.from(d.buffer.slice(d.byteOffset, d.byteOffset + d.length), s, s, 32); }));
  const old = R.Resource.VersionInfo.fromEntries(res.entries)[0], v = old || R.Resource.VersionInfo.createEmpty();
  const nums = [...c.version.split('.').map(Number), 0, 0, 0].slice(0, 4), lang = { lang: v.lang === undefined ? 1033 : Number(v.lang), codepage: 1200 };
  for (const l of v.getAllLanguagesForStringValues()) v.removeAllStringValues(l);
  v.setFileVersion(...nums); v.setProductVersion(...nums);
  v.setStringValues(lang, { ProductName: c.title, FileDescription: c.title, CompanyName: c.author, LegalCopyright: c.author, OriginalFilename: c.name + '.exe', InternalName: c.name, FileVersion: c.version, ProductVersion: c.version });
  v.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  const folder = `${c.name}-${target}`, files = [{ name: `${folder}/${c.name}.exe`, data: Buffer.concat([Buffer.from(exe.generate()), love]) }];
  for (const f of fs.readdirSync(dir).sort()) if (/\.dll$/i.test(f) || f === 'license.txt') files.push({ name: `${folder}/${f}`, data: fs.readFileSync(path.join(dir, f)) });
  return ctx.save(`${folder}.zip`, writeZip(files, { level: 6 }));
}

/** Что меняется в движке, чтобы получилась игра. */
const LOVE_ONLY = ['love.desktop', 'love.png', 'love.svg', '.DirIcon', 'share/applications', 'share/mime', 'share/pixmaps'];
function appRun(s) {
  const at = s.indexOf('if [ -z "$FUSE_PATH" ]');
  if (at < 0) throw new UserError('AppRun в движке изменился, LoveIDE нужно обновить');
  return s.slice(0, at) + 'exec "$APPDIR/bin/love" --fused "$APPDIR/game.love" "$@"\n';
}
const desktop = c => `[Desktop Entry]\nType=Application\nName=${c.title}\nExec=${c.name}\nIcon=${c.name}\nCategories=Game;\nTerminal=false\n`;
/** На Windows AppImage собираем сами и в памяти, без mksquashfs. */
function packImage(dir, { c, love, icon }) {
  const tree = readSquash(fs.readFileSync(path.join(dir, engines.IMAGE))).filter(f => !LOVE_ONLY.some(p => f.path === p || f.path.startsWith(p + '/')));
  const run = tree.find(f => f.path === 'AppRun');
  if (!run?.data) throw new UserError('AppRun в движке изменился, LoveIDE нужно обновить');
  run.data = Buffer.from(appRun(run.data.toString('utf8'))); run.mode = 0o755;
  const add = (path, data) => tree.push({ path, mode: 0o644, data: Buffer.from(data) });
  add('game.love', love); add(`${c.name}.desktop`, desktop(c)); add(`${c.name}.png`, png(icon, 256));
  tree.push({ path: '.DirIcon', mode: 0o777, link: `${c.name}.png` });
  return writeSquash(tree);
}
async function buildLinux(ctx, target) {
  const { c, love, icon } = ctx, [arch, stub] = LINUX[target];
  const dir = target === 'linux-ia32' ? await ctx.engine32(target) : await engines.ensure(ctx.sha, target);
  const stubFile = await engines.tool(stub);
  if (WIN || MAC) return ctx.save(`${c.name}-${arch}.AppImage`, Buffer.concat([fs.readFileSync(stubFile), packImage(dir, ctx)]));
  const mk = await engines.mksquashfs();
  return ctx.tmp(async t => {
    const app = path.join(t, 'AppDir');
    fs.cpSync(dir, app, { recursive: true, verbatimSymlinks: true });
    fs.writeFileSync(path.join(app, 'game.love'), love);
    fs.writeFileSync(path.join(app, 'AppRun'), appRun(fs.readFileSync(path.join(app, 'AppRun'), 'utf8')), { mode: 0o755 });
    for (const f of LOVE_ONLY) fs.rmSync(path.join(app, f), { recursive: true, force: true });
    fs.writeFileSync(path.join(app, `${c.name}.desktop`), desktop(c));
    fs.writeFileSync(path.join(app, `${c.name}.png`), png(icon, 256));
    fs.symlinkSync(`${c.name}.png`, path.join(app, '.DirIcon'));
    const image = path.join(t, 'image');
    await run(mk, [app, image, '-comp', 'zstd', '-root-owned', '-noappend', '-no-progress', '-quiet']);
    return ctx.save(`${c.name}-${arch}.AppImage`, Buffer.concat([fs.readFileSync(stubFile), fs.readFileSync(image)]), 0o755);
  });
}

const xml = s => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
async function buildMac(ctx) {
  const { c, love, icon } = ctx, dir = await engines.ensure(ctx.sha, 'macos'), sign = await engines.rcodesign();
  return ctx.tmp(async t => {
    const app = path.join(t, `${c.name}.app`), links = [], modes = new Map();
    for (const f of readZip(fs.readFileSync(path.join(dir, 'love.zip')))) {
      if (!f.name.startsWith('love.app/') || f.dir) continue;
      const dst = path.join(app, f.name.slice(9));
      if (!dst.startsWith(app + path.sep)) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (f.link) links.push([f.data.toString(), dst]); else { fs.writeFileSync(dst, f.data, { mode: f.mode & 0o777 || 0o644 }); modes.set(slash(path.relative(app, dst)), f.mode & 0o777 || 0o644); }
    }
    if (!WIN) for (const [to, at] of links) fs.symlinkSync(to, at);
    const pf = path.join(app, 'Contents/Info.plist');
    let p = fs.readFileSync(pf, 'utf8');
    if (!p.includes('<plist')) throw new UserError('Info.plist в движке изменил формат, LoveIDE нужно обновить');
    const set = (k, v) => {
      const re = new RegExp(`(<key>${k}</key>\\s*)<string>[^<]*</string>`);
      p = re.test(p) ? p.replace(re, (_, a) => `${a}<string>${xml(v)}</string>`) : p.replace(/<\/dict>\s*<\/plist>/, m => `<key>${k}</key><string>${xml(v)}</string>\n${m}`);
    };
    // .love-файлы пусть открывает сам LÖVE, а не игра
    for (const k of ['CFBundleDocumentTypes', 'UTExportedTypeDeclarations', 'UTImportedTypeDeclarations']) p = dropKey(p, k);
    p = dropKey(p, 'CFBundleIconName');
    set('CFBundleName', c.title); set('CFBundleDisplayName', c.title); set('CFBundleIdentifier', c.package);
    set('CFBundleShortVersionString', c.version); set('CFBundleVersion', c.version); set('CFBundleIconFile', 'game.icns');
    if (c.author) set('NSHumanReadableCopyright', c.author);
    fs.writeFileSync(pf, p);
    const R = path.join(app, 'Contents/Resources');
    fs.writeFileSync(path.join(R, 'game.icns'), icns(icon));
    fs.rmSync(path.join(R, 'OS X AppIcon.icns'), { force: true }); fs.rmSync(path.join(R, 'Assets.car'), { force: true });
    fs.writeFileSync(path.join(R, `${c.name}.love`), love);
    // у части библиотек LÖVE нет имени в Info.plist, а без него их не подписать
    const fw = path.join(app, 'Contents/Frameworks');
    for (const n of fs.readdirSync(fw)) {
      const f = path.join(fw, n, 'Versions/A/Resources/Info.plist');
      if (!fs.existsSync(f)) continue;
      const t = fs.readFileSync(f, 'utf8');
      if (t.includes('</dict>') && !t.includes('<key>CFBundleIdentifier</key>'))
        fs.writeFileSync(f, t.replace(/<\/dict>\s*<\/plist>/, m => `<key>CFBundleIdentifier</key><string>org.love2d.lib.${n.replace(/\W+/g, '-')}</string>\n${m}`));
    }
    // без подписи (хотя бы «своей») Mac на Apple Silicon программу не запустит
    if (WIN) await signWithoutLinks(sign, app, links); else await run(sign, ['sign', app]);
    const files = [];
    const walk = (d, rel) => {
      for (const n of fs.readdirSync(d).sort()) {
        const f = path.join(d, n), r = `${rel}/${n}`, st = fs.lstatSync(f);
        if (WIN && links.some(l => l[1] === f)) continue;       // вместо подмены ниже запишем настоящую ссылку
        if (st.isSymbolicLink()) files.push({ name: r, data: Buffer.from(fs.readlinkSync(f)), link: true });
        else if (st.isDirectory()) walk(f, r);
        else files.push({ name: r, data: fs.readFileSync(f), mode: WIN ? modes.get(r.slice(r.indexOf('/') + 1)) || 0o644 : st.mode & 0o777 });
      }
    };
    walk(app, `${c.name}.app`);
    if (WIN) for (const [to, at] of links) files.push({ name: `${c.name}.app/${slash(path.relative(app, at))}`, data: Buffer.from(to), link: true });
    return ctx.save(`${c.name}-macos-universal.zip`, writeZip(files, { level: 6 }));
  });
}
/** Ссылки в Windows требуют прав администратора, а подпись .app находит библиотеки только через них.
 *  Папки подменяем точками соединения (им права не нужны), а файлы — копиями уже подписанных: подпись выходит та же, что на Linux. */
async function signWithoutLinks(sign, app, links) {
  const real = p => fs.existsSync(p) ? fs.realpathSync(p) : null, files = [];
  // сначала Versions/Current, остальные ссылки идут через неё
  for (const [to, at] of [...links].sort((a, b) => b[1].endsWith('Current') - a[1].endsWith('Current'))) {
    const target = real(path.resolve(path.dirname(at), to));
    if (!target) continue;
    if (fs.statSync(target).isDirectory()) fs.symlinkSync(target, at, 'junction'); else files.push([target, at]);
  }
  const fw = path.join(app, 'Contents/Frameworks');
  for (const n of fs.readdirSync(fw)) if (fs.existsSync(path.join(fw, n, 'Versions/A'))) await run(sign, ['sign', path.join(fw, n, 'Versions/A')]);
  for (const [from, at] of files) fs.copyFileSync(from, at);
  await run(sign, ['sign', app]);
}
function dropKey(p, k) {
  const at = p.indexOf(`<key>${k}</key>`);
  if (at < 0) return p;
  const from = p.indexOf('<', at + k.length + 11), tag = /^<(\w+)(\/?)>/.exec(p.slice(from));
  if (!tag) return p;
  if (tag[2]) return p.slice(0, at) + p.slice(from + tag[0].length);
  let depth = 0; const re = new RegExp(`<(/?)${tag[1]}>`, 'g'); re.lastIndex = from;
  for (let m; (m = re.exec(p));) { depth += m[1] ? -1 : 1; if (!depth) return p.slice(0, at) + p.slice(re.lastIndex); }
  return p;
}

async function androidApp(sha, say) {
  const dir = await engines.ensure(sha, 'android'), app = path.join(dir, 'app');
  if (fs.existsSync(app)) return app;
  const java = await engines.java(), bt = await engines.tool('bundletool'), at = await engines.tool('apktool');
  say('готовлю заготовку .apk (один раз на версию движка)');
  const tmp = path.join(dir, '.tmp-' + process.pid);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    await run(java, ['-jar', bt, 'build-apks', '--mode=universal', `--bundle=${path.join(dir, 'love.aab')}`, `--output=${path.join(tmp, 'u.apks')}`]);
    fs.writeFileSync(path.join(tmp, 'u.apk'), readZip(fs.readFileSync(path.join(tmp, 'u.apks'))).find(f => f.name === 'universal.apk').data);
    await run(java, ['-jar', at, 'd', '-s', '-p', path.join(tmp, 'fw'), '-o', path.join(tmp, 'app'), path.join(tmp, 'u.apk')]);
    move(path.join(tmp, 'app'), app);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return app;
}
async function buildAndroid(ctx) {
  const { c, icon } = ctx, love = writeZip(android.gameFiles(ctx.files, c)), src = await androidApp(ctx.sha, ctx.say);
  const mark = sha256(JSON.stringify([c.package, c.title, c.version, c.orientation, c.androidPermissions, 6]) + sha256(icon.toPNG())).slice(0, 20);
  const cached = path.join(path.dirname(src), `shell-${mark}.apk`);
  if (!fs.existsSync(cached)) await ctx.tmp(async t => {
    ctx.say('собираю оболочку с твоим именем и иконкой');
    const app = path.join(t, 'app');
    fs.cpSync(src, app, { recursive: true });
    const mf = path.join(app, 'AndroidManifest.xml');
    let s = fs.readFileSync(mf, 'utf8'), n = 0;
    const sub = (re, to) => { s = s.replace(re, (...m) => { n++; return typeof to === 'function' ? to(...m) : to; }); };
    sub('package="org.love2d.android"', `package="${c.package}"`);
    sub(/(<application [^>]*android:label=)"[^"]*"/, (_, a) => `${a}"${xml(c.title)}"`);
    if (n !== 2) throw new UserError('Манифест LÖVE для Android изменился, LoveIDE нужно обновить');
    // эти имена общие на весь телефон: с другими играми совпадать нельзя
    s = s.replaceAll('org.love2d.android.DYNAMIC_RECEIVER', `${c.package}.DYNAMIC_RECEIVER`).replaceAll('org.love2d.android.androidx-startup', `${c.package}.androidx-startup`);
    s = s.replace(/\s*<activity [^>]*IntentReceiverActivity"[\s\S]*?<\/activity>/, '');
    s = s.replace('<application ', '<application android:appCategory="game" android:isGame="true" ');
    s = android.manifest(s, c.androidPermissions);
    const o = { landscape: ['sensorLandscape', 'LandscapeLeft LandscapeRight'], portrait: ['sensorPortrait', 'Portrait PortraitUpsideDown'], any: ['fullUser', 'LandscapeLeft LandscapeRight Portrait PortraitUpsideDown'] }[c.orientation] || ['fullUser', ''];
    s = s.replace(/<activity [^>]*GameActivity"[^>]*>/, a => /android:screenOrientation="/.test(a) ? a.replace(/android:screenOrientation="[^"]*"/, `android:screenOrientation="${o[0]}"`) : a.replace('<activity ', `<activity android:screenOrientation="${o[0]}" `));
    s = s.replace(/(<application [^>]*>)/, (_, a) => `${a}<meta-data android:name="SDL_ENV.SDL_ORIENTATIONS" android:value="${o[1]}"/>`);
    // смена темы, языка или шрифта телефона не должна перезапускать игру
    s = s.replace(/android:configChanges="([^"]*)"/, (_, v) => `android:configChanges="${[...new Set([...v.split('|'), 'uiMode', 'locale', 'layoutDirection', 'fontScale', 'density', 'touchscreen', 'colorMode'])].join('|')}"`);
    fs.writeFileSync(mf, s);
    const yf = path.join(app, 'apktool.yml'), code = c.version.split('.').map(Number).concat(0, 0, 0).slice(0, 3).reduce((a, b) => a * 1000 + Math.min(b, 999), 0) || 1;
    fs.writeFileSync(yf, fs.readFileSync(yf, 'utf8').replace(/versionName: .*/, `versionName: '${c.version}'`).replace(/versionCode: .*/, `versionCode: ${code}`)
      .replace(/targetSdkVersion: .*/, "targetSdkVersion: 36"));  // с 37 Android закрывает игре домашнюю сеть без отдельного разрешения
    let icons = 0;
    const res = path.join(app, 'res');
    for (const d of fs.readdirSync(res)) for (const f of /^(drawable|mipmap)/.test(d) ? fs.readdirSync(path.join(res, d)) : [])
      if (/^(love|ic_launcher\w*)\.png$/.test(f)) { const p = path.join(res, d, f); fs.writeFileSync(p, png(icon, nativeImage.createFromPath(p).getSize().width)); icons++; }
    if (!icons) throw new UserError('Не нашёл иконку в заготовке Android, LoveIDE нужно обновить');
    await run(await engines.java(), ['-jar', await engines.tool('apktool'), 'b', '-p', path.join(t, 'fw'), '-o', path.join(t, 'shell.apk'), app]);
    for (const f of fs.readdirSync(path.dirname(src))) if (f.startsWith('shell-')) fs.rmSync(path.join(path.dirname(src), f));
    fs.copyFileSync(path.join(t, 'shell.apk'), cached);
  });
  const entries = readZip(fs.readFileSync(cached)).filter(f => !f.dir && !/^META-INF\/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$/.test(f.name))
    .map(f => ({ name: f.name, data: f.data, store: f.method === 0 }));
  entries.push({ name: 'assets/game.love', data: love, store: true });
  return ctx.save(`${c.name}.apk`, signApk(entries));
}

let running = false;
async function build(project, targets, emit) {
  if (running) throw new UserError('Сборка уже идёт');
  running = true;
  try {
    targets = TARGETS.filter(t => targets.includes(t));
    const c = config(project); check(c);
    let sha = engines.hostSha(c.engine);
    if (!sha && targets.some(t => t !== 'love')) sha = (await engines.remote())[0].sha;
    const outDir = path.join(project, c.out), icon = loadIcon(project, c);
    const files = gameFiles(project, c), love = writeZip(files);
    emit({ e: 'start', targets, files: files.length, size: love.length, sha });
    const results = {};
    const one = async t => {
      const began = Date.now(), say = text => emit({ e: 'say', target: t, text });
      emit({ e: 'target', target: t, state: 'run' });
      const ctx = {
        c, sha, love, files, icon, say,
        save(name, data, mode) { const f = path.join(outDir, name); writeAtomic(f, data, mode); if (mode) fs.chmodSync(f, mode); return slash(f); },
        async tmp(fn) { const d = fs.mkdtempSync(path.join(!WIN && fs.existsSync('/var/tmp') ? '/var/tmp' : os.tmpdir(), 'loveide-')); try { return await fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } },
        async engine32(target) {
          const i = engines.info32(target);
          if (i) { if (i.sha !== sha) say(`32-битный движок другой версии (${i.sha.slice(0, 8)}). Пересобрать под новую можно в разделе «Движок»`); return i.dir; }
          say('собираю 32-битный движок в docker, это нужно один раз (10–20 минут)');
          return engines.build32(target, sha);
        },
      };
      try {
        const f = t === 'love' ? ctx.save(`${c.name}.love`, love) : t === 'macos' ? await buildMac(ctx) : t === 'android' ? await buildAndroid(ctx)
          : t.startsWith('win') ? await buildWin(ctx, t) : await buildLinux(ctx, t);
        results[t] = f;
        emit({ e: 'target', target: t, state: 'ok', file: f, size: fs.statSync(f).size, ms: Date.now() - began });
      } catch (e) { emit({ e: 'target', target: t, state: 'fail', error: e instanceof UserError ? e.message : e.stack }); }
    };
    for (const t of targets) await one(t);
    emit({ e: 'done', ok: Object.keys(results).length, total: targets.length, dir: slash(outDir) });
    return results;
  } finally { running = false; }
}

/** Поставить .apk на подключённый телефон и запустить. */
async function installApk(project, apk) {
  if (!which('adb')) throw new UserError(WIN ? 'Нет программы adb. Скачай Android SDK Platform-Tools с сайта developer.android.com и добавь папку в PATH' : 'Нет программы adb. Поставь пакет android-tools');
  const rows = String(await run('adb', ['devices'])).split(/\r?\n/).filter(l => l.includes('\t')).map(l => l.split('\t'));
  if (!rows.length) throw new UserError('Телефон не найден: подключи его по USB и включи отладку по USB');
  const dev = rows.find(r => r[1] === 'device');
  if (!dev) throw new UserError('Подтверди отладку на экране телефона и повтори');
  const c = config(project);
  try { await run('adb', ['-s', dev[0], 'install', '-r', apk]); }
  catch (e) {
    if (/UPDATE_INCOMPATIBLE/.test(e.message)) throw new UserError(`На телефоне уже есть ${c.package} с другой подписью. Удали старую игру сам (её сохранения сотрутся) или смени имя пакета`);
    throw e;
  }
  await run('adb', ['-s', dev[0], 'shell', 'am', 'start', '-n', `${c.package}/org.love2d.android.GameActivity`]);
  return dev[0];
}
module.exports = { TARGETS, config, saveConfig, build, installApk, KEYS, CONFIG };
