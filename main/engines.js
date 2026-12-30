'use strict';
// Движки LÖVE: берём свежие сборки ветки main из GitHub Actions (LÖVE 12 и всё, что будет после).
const fs = require('fs'), path = require('path'), cp = require('child_process');
const { WIN, MAC, DATA, ROOT, UserError, sha256, writeAtomic, readJson, which, run, download, move } = require('./util');
const { readZip } = require('./zip');

const REPO = 'love2d/love', API = `https://api.github.com/repos/${REPO}`;
const DIR = path.join(DATA, 'engines'), TOOLS = path.join(DATA, 'tools');
const ARTIFACT = {
  'linux-x64': /^love-linux-x64.*appimage$/i, 'linux-arm64': /^love-linux-arm64.*appimage$/i,
  'win-x64': /^love-windows-x64$/i, 'win-arm64': /^love-windows-arm64$/i,
  'macos': /^love-macos$/i, 'android': /^love-android-embed\.aab$/i,
};
// движок для macOS один на обе архитектуры (universal)
const HOST = MAC ? 'macos' : `${WIN ? 'win' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`;
const AI = 'https://github.com/AppImage/';
const TOOL = {
  appimagetool: [AI + 'appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage', 'ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0'],
  'stub-x64': [AI + 'type2-runtime/releases/download/20251108/runtime-x86_64', '2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d'],
  'stub-ia32': [AI + 'type2-runtime/releases/download/20251108/runtime-i686', 'e72ea0b140a0a16e680713238a6f30aad278b62c4ca17919c554864124515498'],
  'stub-arm64': [AI + 'type2-runtime/releases/download/20251108/runtime-aarch64', '00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444'],
  bundletool: ['https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar', 'a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29'],
  apktool: ['https://github.com/iBotPeaches/Apktool/releases/download/v3.0.3/apktool_3.0.3.jar', 'dbf930b076c6b9be08d57c449cacefc3bdd6b71ebd59b3066fc0e1f5b14f9423'],
  'rcodesign-x64': ['https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz', 'dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002'],
  'rcodesign-arm64': ['https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/apple-codesign-0.29.0-aarch64-unknown-linux-musl.tar.gz', '4af92c87ddf52f5f2d1258a3b4e56c7dcb8f1b2468df744976c5f139e031961f'],
  'luals-x64': ['https://github.com/LuaLS/lua-language-server/releases/download/3.19.4/lua-language-server-3.19.4-linux-x64.tar.gz', 'a43117ea088ff99c5b312e57c2d491d5fe4d31c9014550778d95aee1e356a558'],
  // программы для Windows на ARM работают через встроенную в неё эмуляцию x64
  'rcodesign-win': ['https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/apple-codesign-0.29.0-x86_64-pc-windows-msvc.zip', '54bb500e2da7a8de02fcae0f331d1cac6e6d7173b4281042ff9c528ba3159aaa'],
  'luals-win': ['https://github.com/LuaLS/lua-language-server/releases/download/3.19.4/lua-language-server-3.19.4-win32-x64.zip', '2e4c5e5bf7c0efc88af194c16e5defe2bda684ed9c26bdcdfeb8408ca889e95c'],
  'rcodesign-mac': ['https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/apple-codesign-0.29.0-macos-universal.tar.gz', 'd98372d5524226ccf9dc0eda03d4e4f5826182dabb2fc3f2bd303ed9113a748d'],
  'luals-mac-arm64': ['https://github.com/LuaLS/lua-language-server/releases/download/3.19.4/lua-language-server-3.19.4-darwin-arm64.tar.gz', '989887857042ee424e0685f2c75cf0081e4e939a56ffcbac4b4a393988066993'],
  'luals-mac-x64': ['https://github.com/LuaLS/lua-language-server/releases/download/3.19.4/lua-language-server-3.19.4-darwin-x64.tar.gz', '3072a274b6b912a3b5c683d908f54d25be24b09df89a2f4eef39376766087bd4'],
  'luals-arm64': ['https://github.com/LuaLS/lua-language-server/releases/download/3.19.4/lua-language-server-3.19.4-linux-arm64.tar.gz', 'daf2d6378fb77f33276918503e2bef365c68f5b53961e0a6a66ae22657340e6d'],
};
let token = () => '', progress = () => {};
const busy = new Map();                          // чтобы одно и то же не качалось дважды

function once(key, fn) {
  if (!busy.has(key)) busy.set(key, fn().finally(() => busy.delete(key)));
  return busy.get(key);
}
async function api(p) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'LoveIDE' };
  if (token()) headers.Authorization = `Bearer ${token()}`;
  let r;
  try { r = await fetch(API + p, { headers, signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new UserError(`Нет связи с GitHub (${e.cause?.code || e.message})`); }
  // лимит анонимных запросов — 60 в час на IP; за VPN его часто уже кто-то исчерпал
  if ((r.status === 403 || r.status === 429) && ghReady()) return JSON.parse(await run('gh', ['api', `repos/${REPO}${p}`]));
  if (r.status === 403 || r.status === 429) throw new UserError('GitHub временно ограничил число запросов, повтори через час или укажи токен в настройках');
  if (!r.ok) throw new UserError(`GitHub ответил ошибкой ${r.status}`);
  return r.json();
}

/** Последние успешные сборки ветки main. */
async function remote() {
  const d = await api('/actions/runs?branch=main&status=success&event=push&per_page=15');
  const seen = new Set();
  const list = d.workflow_runs.filter(r => /main\.yml$/.test(r.path) && !seen.has(r.head_sha) && seen.add(r.head_sha))
    .map(r => ({ sha: r.head_sha, run: r.id, date: r.created_at, title: (r.head_commit?.message || r.display_title || '').split('\n')[0] }));
  writeAtomic(path.join(DIR, 'remote.json'), JSON.stringify({ at: Date.now(), list }));
  return list;
}
function meta(sha) { return readJson(path.join(DIR, sha, 'engine.json'), null); }
function installed() {
  let names = [];
  try { names = fs.readdirSync(DIR); } catch { /* ещё пусто */ }
  return names.filter(n => /^[0-9a-f]{40}$/.test(n)).map(n => {
    const m = meta(n);
    if (!m) return null;
    const targets = fs.readdirSync(path.join(DIR, n)).filter(t => ARTIFACT[t]);
    return { ...m, artifacts: undefined, targets, host: targets.includes(HOST) };
  }).filter(Boolean).sort((a, b) => a.date < b.date ? 1 : -1);
}
function hostSha(want) {
  const list = installed().filter(e => e.host);
  if (want && want !== 'latest') return list.find(e => e.sha.startsWith(want))?.sha || null;
  return list[0]?.sha || null;
}

let ghOk = null;
function ghReady() {
  if (ghOk === null) ghOk = !!which('gh') && cp.spawnSync('gh', ['auth', 'token'], { stdio: 'ignore', windowsHide: true }).status === 0;
  return ghOk;
}
/** Артефакты CI GitHub отдаёт только вошедшим, поэтому пробуем три дороги. Сумму сверяем с GitHub в любом случае. */
async function fetchArtifact(a, label) {
  const sha = (a.digest || '').replace('sha256:', '');
  if (!sha) throw new UserError('GitHub не сообщил контрольную сумму артефакта');
  const rep = (got, total) => progress({ id: label, label, got, total: total || a.size });
  const errors = [];
  rep(0);
  const ways = [
    ['nightly.link', () => download(`https://nightly.link/${REPO}/actions/artifacts/${a.id}.zip`, { onProgress: rep, sha })],
    token() && ['GitHub (токен из настроек)', () => download(`${API}/actions/artifacts/${a.id}/zip`, { onProgress: rep, sha, headers: { Authorization: `Bearer ${token()}` } })],
    ghReady() && ['GitHub (программа gh)', () => new Promise((ok, bad) => {
      const p = cp.spawn('gh', ['api', `repos/${REPO}/actions/artifacts/${a.id}/zip`], { windowsHide: true }), parts = []; let got = 0, err = '';
      p.stdout.on('data', d => { parts.push(d); got += d.length; rep(got); });
      p.stderr.on('data', d => { err += d; });
      p.on('error', bad);
      p.on('close', c => {
        const d = Buffer.concat(parts);
        if (c) bad(new UserError(err.trim().slice(0, 300)));
        else if (sha256(d) !== sha) bad(new UserError('контрольная сумма не сошлась'));
        else ok(d);
      });
    })],
  ].filter(Boolean);
  for (const [name, f] of ways) {
    try { const d = await f(); progress({ id: label, done: true }); return d; }
    catch (e) { errors.push(`${name}: ${e.message}`); }
  }
  progress({ id: label, done: true });
  throw new UserError(`Не удалось скачать движок (${label}).\n${errors.join('\n')}\n` +
    'Запасной путь: войди в GitHub командой «gh auth login» или укажи токен в настройках LoveIDE (раздел «Движок»).');
}

async function ensureMeta(sha) {
  let m = meta(sha);
  if (m) return m;
  const list = readJson(path.join(DIR, 'remote.json'), { list: [] }).list;
  const r = list.find(x => x.sha === sha) || (await remote()).find(x => x.sha === sha);
  if (!r) throw new UserError(`Сборки ${sha.slice(0, 8)} больше нет в списке GitHub`);
  const d = await api(`/actions/runs/${r.run}/artifacts?per_page=100`);
  m = { ...r, artifacts: d.artifacts.filter(a => !a.expired).map(a => ({ id: a.id, name: a.name, size: a.size_in_bytes, digest: a.digest })) };
  return m;
}

/** Папка с движком target нужной версии; если её нет — скачать и распаковать. */
function ensure(sha, target) {
  const dst = path.join(DIR, sha, target);
  if (fs.existsSync(dst)) return Promise.resolve(dst);
  return once(`${sha}/${target}`, async () => {
    const m = await ensureMeta(sha);
    const a = m.artifacts.find(x => ARTIFACT[target].test(x.name));
    if (!a) throw new UserError(`В сборке ${sha.slice(0, 8)} нет движка для «${target}» (GitHub хранит артефакты 90 дней)`);
    const files = readZip(await fetchArtifact(a, `LÖVE ${sha.slice(0, 8)} · ${target}`));
    const tmp = path.join(DIR, `.new-${sha.slice(0, 8)}-${target}-${process.pid}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try {
      let ready = path.join(tmp, 'ready');
      if (target.startsWith('linux')) await unsquash(files.find(f => /appimage$/i.test(f.name)).data, tmp, ready);
      else {
        fs.mkdirSync(ready);
        if (target.startsWith('win')) {
          const inner = files.find(f => /\.zip$/i.test(f.name));
          for (const f of inner ? readZip(inner.data) : files) {
            const base = path.basename(f.name);
            if (!f.dir && /\.(dll|exe|txt)$/i.test(base) && !/^(changes|readme)\.txt$/i.test(base)) fs.writeFileSync(path.join(ready, base), f.data);
          }
        } else if (target === 'macos') {
          const zip = files.find(f => /\.zip$/i.test(f.name)).data;
          fs.writeFileSync(path.join(ready, 'love.zip'), zip);
          if (MAC) unpackApp(zip, ready);
        }
        else fs.writeFileSync(path.join(ready, 'love.aab'), files.find(f => /\.aab$/i.test(f.name)).data);
      }
      writeAtomic(path.join(DIR, sha, 'engine.json'), JSON.stringify(m, null, 1));
      move(ready, dst);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    return dst;
  });
}
/** На самом Mac движок нужен и распакованным: love.app со ссылками и правами на запуск. */
function unpackApp(zip, dst) {
  for (const f of readZip(zip)) {
    if (!f.name.startsWith('love.app/')) continue;
    const p = path.join(dst, ...f.name.split('/'));
    if (!p.startsWith(dst + path.sep)) continue;
    if (f.dir) { fs.mkdirSync(p, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (f.link) fs.symlinkSync(f.data.toString(), p); else fs.writeFileSync(p, f.data, { mode: f.mode & 0o777 || 0o644 });
  }
}
/** На Windows и Mac движок для Linux хранится нераспакованным образом: ссылки и права на диске Windows не сохранить. */
const IMAGE = 'image.sqfs';
async function unsquash(img, tmp, dst) {
  // squashfs идёт сразу за ELF: смещение = конец таблицы секций
  let off = Number(img.readBigUInt64LE(0x28)) + img.readUInt16LE(0x3A) * img.readUInt16LE(0x3C);
  if (img.toString('latin1', off, off + 4) !== 'hsqs') {
    off = -1;
    while ((off = img.indexOf('hsqs', off + 1)) >= 0 && !(img.readUInt16LE(off + 28) === 4 && img.readUInt16LE(off + 30) === 0));
    if (off < 0) throw new UserError('Не удалось распаковать AppImage движка');
  }
  // на Mac движок Linux тоже нечем распаковать (заглушки AppImage — программы для Linux), поэтому так же
  if (WIN || MAC) { fs.mkdirSync(dst); fs.writeFileSync(path.join(dst, IMAGE), img.subarray(off)); return; }
  // заглушка нашей архитектуры умеет распаковать образ любой архитектуры, и FUSE для этого не нужен
  const stub = await tool(process.arch === 'arm64' ? 'stub-arm64' : 'stub-x64'), f = path.join(tmp, 'unpack.AppImage');
  fs.writeFileSync(f, Buffer.concat([fs.readFileSync(stub), img.subarray(off)]), { mode: 0o755 });
  await run(f, ['--appimage-extract'], { cwd: tmp });
  fs.rmSync(f);
  fs.renameSync(path.join(tmp, 'squashfs-root'), dst);
}

/** Вспомогательная программа для сборки (версии закреплены, сумма проверяется). */
function tool(key) {
  const f = path.join(TOOLS, key + (TOOL[key][0].endsWith('.jar') ? '.jar' : ''));
  if (fs.existsSync(f)) return Promise.resolve(f);
  return once('tool/' + key, async () => {
    const d = await download(TOOL[key][0], { sha: TOOL[key][1], onProgress: (got, total) => progress({ id: key, label: key, got, total }) });
    progress({ id: key, done: true });
    writeAtomic(f, d, 0o755);
    return f;
  });
}
/** Распакованный инструмент: папка TOOLS/name. unpack(tmp) должен вернуть готовую папку. */
function toolDir(name, unpack) {
  const dst = path.join(TOOLS, name);
  if (fs.existsSync(dst)) return Promise.resolve(dst);
  return once('dir/' + name, async () => {
    const tmp = path.join(TOOLS, `.new-${name}-${process.pid}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try { move(await unpack(tmp), dst); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    return dst;
  });
}
async function mksquashfs() {
  const d = await toolDir('appimagetool-dir', async tmp => {
    await run(await tool('appimagetool'), ['--appimage-extract'], { cwd: tmp });
    return path.join(tmp, 'squashfs-root');
  });
  return fs.readdirSync(d, { recursive: true }).map(f => path.join(d, f)).find(f => path.basename(f) === 'mksquashfs' && fs.statSync(f).isFile());
}
const EXE = WIN ? '.exe' : '';
/** Распаковать zip в папку dst, отбросив strip верхних папок. */
function unzip(data, dst, strip = 0) {
  for (const f of readZip(data)) {
    const p = path.join(dst, ...f.name.split('/').slice(strip));
    if (f.dir || !p.startsWith(dst + path.sep)) continue;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, f.data);
  }
  return dst;
}
async function java() {
  const d = await toolDir('jre', async tmp => {
    const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
    const [a] = JSON.parse(await download(`https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=${arch}&image_type=jre&os=${WIN ? 'windows' : MAC ? 'mac' : 'linux'}&vendor=eclipse`));
    const p = a.binary.package;
    const data = await download(p.link, { sha: p.checksum, onProgress: (got, total) => progress({ id: 'jre', label: 'Java (для Android)', got, total: total || p.size }) });
    progress({ id: 'jre', done: true });
    if (WIN) return unzip(data, path.join(tmp, 'x'), 1);
    fs.writeFileSync(path.join(tmp, 'jre.tgz'), data);
    fs.mkdirSync(path.join(tmp, 'x'));
    await run('tar', ['xzf', path.join(tmp, 'jre.tgz'), '-C', path.join(tmp, 'x'), '--strip-components=1']);
    return path.join(tmp, 'x');
  });
  // у Mac внутри архива ещё одна вложенность: Contents/Home
  const home = path.join(d, 'Contents/Home');
  return path.join(fs.existsSync(home) ? home : d, 'bin', 'java' + EXE);
}
/** Инструмент из архива, распакованный в TOOLS/name. */
const packed = (name, key) => toolDir(name, async tmp => {
  const f = await tool(key);
  if (WIN) { unzip(fs.readFileSync(f), path.join(tmp, 'x')); fs.rmSync(f, { force: true }); return path.join(tmp, 'x'); }
  fs.mkdirSync(path.join(tmp, 'x'));
  await run('tar', ['xzf', f, '-C', path.join(tmp, 'x')]);
  fs.rmSync(f);
  return path.join(tmp, 'x');
});
async function rcodesign() {
  const d = await packed('rcodesign', WIN ? 'rcodesign-win' : MAC ? 'rcodesign-mac' : 'rcodesign-' + process.arch);
  return fs.readdirSync(d, { recursive: true }).map(f => path.join(d, f)).find(f => path.basename(f) === 'rcodesign' + EXE);
}
async function luaServer(install) {
  const sys = which('lua-language-server');
  if (sys) return sys;
  const f = path.join(TOOLS, 'lua-language-server/bin/lua-language-server' + EXE);
  if (fs.existsSync(f)) return f;
  if (!install) return null;
  await packed('lua-language-server', WIN ? 'luals-win' : MAC ? 'luals-mac-' + process.arch : 'luals-' + process.arch);
  return f;
}

/* 32-битных сборок LÖVE в CI нет: их один раз собирает docker по рецептам из папки recipes. */
const D32 = path.join(DIR, 'ia32');
function info32(target) {
  const dir = path.join(D32, target);
  return fs.existsSync(dir) ? { dir, sha: readJson(path.join(D32, target + '.json'), {}).sha || '' } : null;
}
function build32(target, sha, onLog) {
  return once('32/' + target, async () => {
    if (!which('docker')) throw new UserError('Официальных 32-битных сборок LÖVE нет. LoveIDE соберёт движок сама, но для этого нужен docker.');
    fs.mkdirSync(D32, { recursive: true });
    const tmp = path.join(D32, `.new-${target}-${process.pid}`);
    fs.mkdirSync(tmp, { recursive: true });
    const recipes = path.join(ROOT, 'recipes'), linux = target === 'linux-ia32';
    const env = { OWNER: WIN || MAC ? '0:0' : `${process.getuid()}:${process.getgid()}`, ...((WIN || MAC) && { IMAGE }), LOVE_COMMIT: sha, LUAJIT_TIME: '1795877850',
      APPIMAGE_SOURCE_COMMIT: '801b4c0f736b1605d6e46ac82b42827a1b35bc18', MEGASOURCE_COMMIT: '14937cda16712142223af85301d261153a35719b' };
    try {
      await run('docker', ['run', '--rm', '-w', '/work', ...(linux ? ['--platform', 'linux/386'] : []), ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        '-v', `${recipes}:/recipes:ro`, '-v', `${tmp}:/out`, linux ? 'i386/debian:bookworm-slim' : 'debian:trixie-slim',
        'bash', linux ? '/recipes/linux32.sh' : '/recipes/win32.sh'], { onLog });
      const dst = path.join(D32, target);
      fs.rmSync(dst, { recursive: true, force: true });
      move(path.join(tmp, linux ? 'AppDir' : 'love'), dst);
      writeAtomic(path.join(D32, target + '.json'), JSON.stringify({ sha }));
      return dst;
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
}
/** Программа движка внутри его папки. */
const exe = dir => path.join(dir, WIN ? 'love.exe' : MAC ? 'love.app/Contents/MacOS/love' : 'AppRun');
function remove(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new UserError('Странный номер версии');
  fs.rmSync(path.join(DIR, sha), { recursive: true, force: true });
}
/** Команда love в терминале IDE всегда запускает текущий движок. */
function loveCommand(sha) {
  const dir = path.join(DATA, 'bin');
  if (WIN) {
    // путь от самого файла: cmd читает .cmd в старой кодировке, и русское имя пользователя в полном пути всё сломало бы
    const exe = ['lovec.exe', 'love.exe'].find(f => fs.existsSync(path.join(DIR, sha, HOST, f)));
    writeAtomic(path.join(dir, 'love.cmd'), `@"%~dp0..\\engines\\${sha}\\${HOST}\\${exe}" %*\r\n`);
    return dir;
  }
  const q = s => `'${s.replaceAll("'", "'\\''")}'`;
  writeAtomic(path.join(dir, 'love'), `#!/bin/sh\nexec ${q(exe(path.join(DIR, sha, HOST)))} "$@"\n`, 0o755);
  return dir;
}
module.exports = {
  HOST, DIR, IMAGE, exe, remote, installed, hostSha, ensure, tool, mksquashfs, java, rcodesign, luaServer, info32, build32, remove, loveCommand,
  setup(o) { token = o.token; progress = o.progress; },
};
