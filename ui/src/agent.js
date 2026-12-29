// Инструменты для ИИ-агентов (MCP). Агент делает то же, что и человек в IDE, и теми же средствами:
// правит открытые вкладки, запускает игру в панели, видит её консоль и ошибки. Протокол — в main/mcp.js.
import { call, on, fire, h, fill, base, dir, toast } from './util.js';
import { S, DEFAULTS, rel, abs, saveSettings } from './store.js';
import * as E from './editor.js';
import * as Game from './game.js';
import * as Side from './side.js';
import { D, req, step, errAt } from './debug.js';
import { problems, lspState, startLsp, query, editsByFile, pathOfUri } from './lsp.js';
import { newTerm } from './term.js';
import guide from './agent-guide.js';

let ide = {};                                             // то, что умеет только main.js
export let mcp = { on: false, token: '', url: '', error: '', client: null };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms) => { const end = Date.now() + ms; while (!f()) { if (Date.now() >= end) return false; await sleep(40); } return true; };
const fail = t => { throw new Error(t); };
const cut = (s, n) => s.length > n ? s.slice(0, n) + `\n…обрезано, всего ${s.length} символов` : s;

/* ---- что происходило в игре ---- */
let log = [], seq = 0, stats = null, prof = null, lastExit = null;
function note(kind, text, at) {
  const l = log.at(-1);
  if (l && l.kind === kind && l.text === text && l.at === at) { l.count++; l.n = ++seq; return; }
  log.push({ n: ++seq, kind, text: cut(text, 6000), at, count: 1 }); if (log.length > 3000) log = log.slice(-2000);
}
const cleanTrace = t => (t || '').trim().split('\n').filter(l => !/bridge\.lua|\[love "|\[C\]: in function 'xpcall'/.test(l)).join('\n');
on('game', m => {
  if (m.e === 'hello') { stats = null; lastExit = null; }
  if (m.e === 'stats') stats = m;
  if (m.e === 'prof') prof = m;
  if (m.e === 'log') note(m.level === 'error' ? 'ошибка' : 'print', m.text, m.f && `${m.f}:${m.l}`);
  if (m.e === 'out') note(m.level === 'err' ? 'stderr' : 'stdout', m.text);
  if (m.e === 'break' && m.reason === 'error' || m.e === 'error') note('ошибка', m.msg + (m.trace ? '\n' + cleanTrace(m.trace) : ''));
  if (m.e === 'reload') note('замена', m.ok ? `${m.path} заменён на ходу` : `${m.path}: ${m.why}`);
  if (m.e === 'exit') { lastExit = m; note('ide', m.err ? 'Игра не запустилась: ' + m.err : m.stopped ? 'Игра остановлена' : `Игра закрылась (${m.signal ? 'сигнал ' + m.signal : 'код ' + m.code})`); }
});
const lines = l => l.map(x => `[${x.kind}]${x.at ? ` ${x.at}` : ''} ${x.text}${x.count > 1 ? `  (×${x.count})` : ''}`).join('\n');
function consoleText(since = 0, limit = 100) {
  const all = log.filter(x => x.n > since), l = all.slice(-limit);
  return (all.length > l.length ? `…пропущено более ранних записей: ${all.length - l.length}\n` : '') + (lines(l) || 'пусто');
}
const inBreak = () => D.brk ? D.frame || 1 : undefined;
function gameState() {
  const b = D.brk, o = { game: b ? (b.reason === 'error' ? 'упала с ошибкой и стоит на ней: смотри game_vars и game_console, затем исправь код и вызови game_run' : 'стоит в отладчике') : Game.G.on ? (Game.G.paused ? 'на паузе' : D.run ? 'идёт' : 'запускается') : 'не запущена' };
  if (b) { if (b.reason === 'error') o.error = b.msg; o.stack = b.stack.filter(f => f.l > 0).slice(0, 20).map((f, i) => `${i + 1}. ${f.f}:${f.l} ${f.n}`); }
  if (Game.G.on && stats) Object.assign(o, { fps: Math.round(stats.fps), size: `${stats.w}×${stats.h}`, frame: stats.frame, update_ms: +stats.upd.toFixed(2), draw_ms: +stats.drw.toFixed(2), draw_calls: stats.draws, lua_memory_kb: Math.round(stats.mem) });
  if (!Game.G.on && lastExit && !lastExit.stopped) o.last_exit = lastExit.err || (lastExit.signal ? `сигнал ${lastExit.signal}` : `код ${lastExit.code}`);
  return o;
}
const needGame = () => { if (!Game.G.on || !D.run) fail('Игра не запущена, вызови game_run'); };

/* ---- файлы ---- */
const needProject = () => { if (!S.root) fail('Проект не открыт: вызови project_open или project_create'); };
function norm(p) {
  p = String(p).trim(); if (S.boot.win) p = p.replaceAll('\\', '/').replace(/^[a-z]:/, d => d.toUpperCase());
  const out = [], a = abs(p); for (const x of a.split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); }
  return (a.startsWith('/') ? '/' : '') + out.join('/');
}
/** Путь внутри проекта. Наружу файловые инструменты не ходят. */
function inside(p, rootToo) {
  needProject(); const f = norm(p || '.');
  if (f === S.root ? !rootToo : !f.startsWith(S.root + '/')) fail(f === S.root ? 'Нужен файл или папка внутри проекта' : `«${p}» вне проекта ${S.root}`);
  return f;
}
async function text(f) {
  const open = E.textOf(f); if (open !== null) return open;
  const r = await call('read', f); if (r.text === undefined) fail(r.big ? 'Файл больше 20 МБ' : `«${rel(f)}» не текстовый, ${r.size} байт`);
  return r.text;
}
const isImage = f => /\.(png|jpe?g)$/i.test(f);
async function put(f, t) {
  let old = null; if (await call('exists', f)) old = await text(f);
  if (old !== null && old.includes('\r\n')) t = t.replace(/\r?\n/g, '\r\n');
  if (old === t) return false;
  if (E.textOf(f) !== null) { if (!await E.replaceText(f, t)) fail(`«${rel(f)}» не сохранился: его только что изменила другая программа. Прочитай файл заново`); } else await call('write', f, t);
  return true;
}
/** Показать пользователю правку, но не отбирать у него редактор, пока он сам печатает. */
async function follow(f, line) { if (S.set.mcpFollow && !(document.hasFocus() && E.editor().hasTextFocus())) await E.open(f, line, 1, false); }
const SEV = { 8: 'ошибка', 4: 'предупреждение', 2: 'совет', 1: 'совет' };
const probs = (f, all) => (problems.get(f) || []).filter(m => all || m.severity >= 4).sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber).map(m => `${rel(f)}:${m.startLineNumber}:${m.startColumn} ${SEV[m.severity]}: ${m.message.split('\n')[0]}${m.code ? ` (${m.code})` : ''}`);
let checked = new Map(); on('problems', p => checked.set(p, Date.now()));
async function after(f, what) {
  if (!/\.lua$/.test(f) || !S.set.lsp || !S.set.diagnostics) return what;
  const t0 = Date.now(); if (await until(() => checked.get(f) > t0, 1300)) await sleep(150);
  const l = probs(f); return what + (l.length ? `\n\nПроверка кода нашла:\n${l.slice(0, 30).join('\n')}` : '\nПроверка кода: замечаний нет.');
}
const firstDiff = (a, b) => { const x = a.split('\n'), y = b.split('\n'); let i = 0; while (i < y.length - 1 && x[i] === y[i]) i++; return i + 1; };
async function change(f, fn) { const was = await text(f), now = fn(was); const ok = await put(f, now); if (ok) await follow(f, firstDiff(was, now)); return ok; }
/** Применить правки языкового сервера к тексту. */
function apply(t, edits) {
  const at = [0]; for (let i = t.indexOf('\n'); i >= 0; i = t.indexOf('\n', i + 1)) at.push(i + 1);
  const pos = (l, c) => l > at.length ? t.length : Math.min(t.length, at[l - 1] + c - 1);
  for (const e of [...edits].map(e => ({ a: pos(e.range.startLineNumber, e.range.startColumn), b: pos(e.range.endLineNumber, e.range.endColumn), s: e.text })).sort((x, y) => y.a - x.a || y.b - x.b)) t = t.slice(0, e.a) + e.s + t.slice(e.b);
  return t;
}
const point = a => ({ position: { line: a.line - 1, character: a.column - 1 } });
async function places(list) {
  const out = [];
  for (const l of [list || []].flat().slice(0, 200)) { const u = pathOfUri(l.targetUri || l.uri), r = l.targetSelectionRange || l.range, t = await text(u).catch(() => ''); out.push(`${rel(u)}:${r.start.line + 1}:${r.start.character + 1}  ${(t.split('\n')[r.start.line] || '').trim().slice(0, 160)}`); }
  return out.join('\n') || 'Ничего не нашлось';
}

/* ---- долгие дела: сборка, скачивание, команды терминала ---- */
const jobs = new Map(); let jobId = 0;
function job(title, start) {
  const j = { id: ++jobId, title, out: '', done: false, ok: null, at: Date.now(), read: 0 };
  j.add = s => { j.out += s; if (j.out.length > 400000) { const n = j.out.length - 300000; j.out = j.out.slice(n); j.read = Math.max(0, j.read - n); } };
  jobs.set(j.id, j); for (const [k, v] of jobs) if (jobs.size > 30 && v.done) jobs.delete(k);
  j.end = Promise.resolve().then(() => start(j)).then(r => { j.ok = true; if (r) j.add(r); }, e => { j.ok = false; j.add('\n' + e.message); }).finally(() => { j.done = true; });
  return j;
}
async function report(j, wait) {
  await Promise.race([j.end, sleep(Math.max(0, Math.min(wait, 55)) * 1000)]);
  const s = j.out.slice(j.read), n = 24000, body = s.length > n ? s.slice(0, 6000) + `\n…пропущено ${s.length - n} символов…\n` + s.slice(6000 - n) : s; j.read = j.out.length;
  const t = ((Date.now() - j.at) / 1000).toFixed(1);
  if (j.done && !j.ok) fail(`${j.title}: не получилось, ${t} с\n${body}`);
  return `${j.done ? `Готово за ${t} с` : `Ещё идёт (${t} с). Узнать дальше: job с id=${j.id}`}\n${body.trim() || (j.done ? '' : 'пока без вывода')}`.trim();
}
const execs = new Map();
on('exec', m => { const e = execs.get(m.id) || {}; if (!execs.has(m.id)) execs.set(m.id, e); if (m.d !== undefined) e.j ? e.j.add(m.d) : e.early = (e.early || '') + m.d; if (m.exit !== undefined) { e.exit = m; e.end?.(); } });
const shell = (command, cwd) => job('Команда', async j => {
  const id = await call('exec', command, cwd), e = execs.get(id) || {}; execs.set(id, e); e.j = j; j.stop = () => call('execKill', id); if (e.early) j.add(e.early);
  if (!e.exit) await new Promise(ok => { e.end = ok; });
  execs.delete(id); if (e.exit.err) fail(e.exit.err); if (e.exit.exit !== 0) fail(`[код выхода ${e.exit.exit}]`); return '\n[код выхода 0]';
});
let building = null;
on('build', m => {
  if (!building) return; const j = building;
  if (m.e === 'say') j.add(`${m.target}: ${m.text}\n`);
  if (m.e === 'target' && m.state === 'ok') j.add(`${m.target}: готово, ${m.file}, ${(m.size / 1e6).toFixed(1)} МБ\n`);
  if (m.e === 'target' && m.state === 'fail') { j.add(`${m.target}: ОШИБКА: ${m.error}\n`); j.bad = true; }
});
on('build32', l => { for (const j of jobs.values()) if (j.b32 && !j.done) j.add(l); });

/* ---- инструменты ---- */
const T = [], str = (description, x) => ({ type: 'string', description, ...x }), num = (description, x) => ({ type: 'number', description, ...x }), int = (description, x) => ({ type: 'integer', description, ...x }), bool = description => ({ type: 'boolean', description }), one = (list, description) => ({ type: 'string', enum: list, description }), arr = (items, description) => ({ type: 'array', items, description });
/** Имя, описание, параметры (со звёздочкой обязательные), свойства, работа. */
function tool(name, description, params, hints, run) {
  const properties = {}, required = []; for (const k in params) { const n = k.replace('*', ''); properties[n] = params[k]; if (n !== k) required.push(n); }
  T.push({ name, run, lock: hints.lock, def: { name, description, inputSchema: { type: 'object', properties, ...(required.length && { required }), additionalProperties: false }, annotations: { readOnlyHint: !!hints.ro, destructiveHint: !!hints.del, openWorldHint: !!hints.net } } });
}
const ro = { ro: true }, lock = { lock: true }, FILE = str('Путь от корня проекта, например src/player.lua'), LINE = int('Номер строки, с 1', { minimum: 1 }), COL = int('Номер столбца, с 1', { minimum: 1 });
const shown = v => typeof v === 'string' ? v : JSON.stringify(v, null, 1);

tool('guide', 'Прочитай первым. Как писать игры на LÖVE 12 и работать в LoveIDE: порядок работы, отличия LÖVE 12, отладка, сборка.', {}, ro, () => guide);
tool('ide_status', 'Что сейчас в IDE: проект, открытые файлы, место курсора и выделенный пользователем текст, состояние игры, движок, число проблем в коде.', {}, ro, async () => {
  const e = await call('engines'), t = E.current(), ed = E.editor(), sel = t?.model && ed.getModel()?.getValueInRange(ed.getSelection()), g = S.root && await call('git').catch(() => null), all = [...problems.keys()].flatMap(f => problems.get(f));
  return { project: S.root || 'не открыт', active_file: t ? rel(t.path) : null, cursor_line: t?.model ? ed.getPosition().lineNumber : null, selected_text: sel ? cut(sel, 4000) : undefined, open_files: E.openTabs().map(t => rel(t.path)), unsaved: E.anyDirty().map(t => rel(t.path)), ...gameState(), errors: all.filter(m => m.severity === 8).length, warnings: all.filter(m => m.severity === 4).length, code_server: lspState.text, engine: e.installed.find(x => x.host && (!S.config || S.config.engine === 'latest' || x.sha === S.config.engine))?.sha.slice(0, 8) || 'не установлен: engines, action=install', git_branch: g?.branch, git_changed: g && Object.keys(g.files).slice(0, 100), system: S.boot.host };
});

tool('project_list', 'Недавние проекты и готовые шаблоны игр.', {}, ro, async () => ({ recent: (await call('boot')).recent.map(r => r.path), templates: S.boot.templates.map(t => ({ id: t.id, name: t.name, about: t.about })) }));
const switchTo = async p => { if (S.root && !await E.saveAll(true)) fail('Есть файлы, которые не сохраняются: их изменила другая программа. Спроси пользователя'); await ide.openProject(p); return { project: S.root, files: (await call('walk')).slice(0, 200) }; };
tool('project_open', 'Открыть папку с игрой. Текущий проект сохранится и закроется вместе с игрой и терминалами.', { 'path*': str('Полный путь к папке') }, lock, a => switchTo(a.path));
tool('project_create', 'Создать новую игру из шаблона и открыть её.', { 'name*': str('Название, оно же имя папки'), template: { ...str('Шаблон из project_list, по умолчанию empty'), default: 'empty' }, folder: str('Полный путь к папке, внутри которой создать. По умолчанию рядом с последним проектом') }, lock, async a => {
  const tpl = a.template || 'empty'; if (!S.boot.templates.some(t => t.id === tpl)) fail(`Нет шаблона «${tpl}». Есть: ${S.boot.templates.map(t => t.id).join(', ')}`);
  const near = S.root || (await call('boot')).recent[0]?.path;
  return switchTo(await call('createProject', { dir: a.folder || (near ? dir(near) : S.boot.home), name: a.name, template: tpl }));
});
const CFG = ['title', 'name', 'version', 'author', 'package', 'icon', 'orientation', 'exclude', 'androidPermissions', 'androidAsk', 'out'];
tool('project_config', 'Настройки игры для сборки (loveide.json). Без set — прочитать. Ключи: title, name (латиницей), version, author, package, icon (PNG), orientation (landscape, portrait, any), exclude (список масок), androidPermissions (короткие имена из ответа или полные строки манифеста), androidAsk (start, code), out.', { set: { type: 'object', description: 'Что поменять, например {"title":"Моя игра","version":"1.1.0"}' } }, lock, async a => {
  needProject(); const items = S.boot.android.groups.flatMap(g => g.items), p = { ...a.set };
  for (const k in p) if (!CFG.includes(k)) fail(`Нет настройки «${k}». Есть: ${CFG.join(', ')}`);
  for (const k of ['exclude', 'androidPermissions']) if (p[k] && !Array.isArray(p[k])) fail(`${k} должен быть списком`);
  if (p.orientation && !['landscape', 'portrait', 'any'].includes(p.orientation)) fail('orientation: landscape, portrait или any');
  if (p.androidPermissions) p.androidPermissions = [...new Set(p.androidPermissions.flatMap(n => items.find(i => i.id === n)?.names || (n.includes('.') ? [n] : fail(`Нет разрешения «${n}»`))))];
  if (Object.keys(p).length) { S.config = await call('saveConfig', p); Side.paintConfig(); }
  return { config: S.config, android_permission_names: Object.fromEntries(items.map(i => [i.id, i.label])) };
});

tool('file_list', 'Файлы проекта. Без path — весь проект, с path — одна папка.', { path: str('Папка от корня проекта') }, ro, async a => {
  if (a.path) { const d = inside(a.path, true); return (await call('list', d)).map(f => f.name + (f.dir ? '/' : '')).join('\n') || 'пусто'; }
  needProject(); const l = await call('walk'); return l.slice(0, 1500).join('\n') + (l.length > 1500 ? `\n…ещё ${l.length - 1500}` : '') || 'В проекте нет файлов';
});
tool('file_read', 'Прочитать файл с номерами строк, вместе с несохранёнными правками пользователя. PNG и JPG вернутся картинкой.', { 'path*': FILE, from: int('Первая строка', { minimum: 1 }), to: int('Последняя строка', { minimum: 1 }) }, ro, async a => {
  const f = inside(a.path); if (isImage(f)) { const i = await call('image', f); return { content: [{ type: 'image', data: i.data, mimeType: 'image/png' }, { type: 'text', text: `${rel(f)}: ${i.width}×${i.height}` }] }; }
  const l = (await text(f)).split(/\r?\n/), from = a.from || 1, to = Math.min(l.length, a.to || from + 1999); if (from > l.length) fail(`В файле всего ${l.length} строк`);
  return cut(l.slice(from - 1, to).map((x, i) => `${from + i}\t${x}`).join('\n'), 120000) + (to < l.length ? `\n…всего строк ${l.length}, читай дальше с from=${to + 1}` : '');
});
tool('file_write', 'Записать файл целиком: новый или вместо старого. Папки создаются сами. Для правки существующего удобнее file_edit. В ответе — ошибки, которые нашла проверка кода.', { 'path*': FILE, 'text*': str('Полный текст файла') }, { lock: true, del: true }, async a => {
  const f = inside(a.path), had = await call('exists', f); if (!await put(f, a.text)) return `«${rel(f)}» уже такой`;
  await follow(f); return after(f, `${had ? 'Записан' : 'Создан'} ${rel(f)}, строк: ${a.text.split('\n').length}`);
});
tool('file_edit', 'Заменить куски текста в файле. Каждый old должен встречаться ровно один раз (или укажи all). Правки применяются по порядку, и если одна не подходит, файл не меняется. Пользователь может отменить их через Ctrl+Z. В ответе — ошибки проверки кода.', { 'path*': FILE, 'edits*': arr({ type: 'object', properties: { old: str('Что найти, точно как в файле, без номеров строк'), new: str('На что заменить'), all: bool('Заменить все вхождения') }, required: ['old', 'new'], additionalProperties: false }, 'Список замен') }, lock, async a => {
  const f = inside(a.path); let n = 0;
  if (!a.edits.length) fail('Список правок пуст');
  const ok = await change(f, was => {
    const crlf = was.includes('\r\n'); let t = crlf ? was.replaceAll('\r\n', '\n') : was;
    a.edits.forEach((e, i) => {
      const old = String(e.old ?? '').replaceAll('\r\n', '\n'), to = String(e.new ?? '').replaceAll('\r\n', '\n'); if (!old) fail(`Правка ${i + 1}: пустой old`);
      const c = t.split(old).length - 1; if (!c) fail(`Правка ${i + 1}: такого текста в файле нет. Перечитай файл через file_read`); if (c > 1 && !e.all) fail(`Правка ${i + 1}: текст встречается ${c} раза. Добавь соседние строки или all=true`);
      t = t.split(old).join(to); n += c;
    });
    return crlf ? t.replaceAll('\n', '\r\n') : t;
  });
  return ok ? after(f, `${rel(f)}: заменено мест: ${n}`) : 'Файл не изменился';
});
tool('file_move', 'Переименовать, переместить или скопировать файл либо папку. С copy=true можно скопировать в проект и файл снаружи, например картинку.', { 'from*': str('Откуда'), 'to*': str('Куда, вместе с новым именем'), copy: bool('Копировать, а не перемещать') }, lock, async a => {
  needProject(); const from = a.copy ? norm(a.from) : inside(a.from), to = inside(a.to);
  if (!a.copy && !await E.saveAll(true)) fail('Не удалось сохранить открытые файлы');
  await call('place', from, to, !!a.copy); if (!a.copy) await E.moved(from, to); return `${a.copy ? 'Скопировано' : 'Перемещено'}: ${rel(from)} → ${rel(to)}`;
});
tool('file_delete', 'Удалить файл или папку в корзину системы, откуда их можно вернуть.', { 'path*': FILE }, { lock: true, del: true }, async a => { const f = inside(a.path); if (!await call('exists', f)) fail('Такого файла нет'); await call('trash', f); E.removed(f); return `${rel(f)} в корзине`; });
const Q = { 'query*': str('Что искать'), regex: bool('Это регулярное выражение JavaScript'), word: bool('Только слово целиком'), cased: bool('Учитывать регистр'), include: str('Только файлы: *.lua, src/*') };
const find = async a => { needProject(); if (!a.query) fail('Пустой запрос'); if (E.anyDirty().length) await E.saveAll(true); return call('search', { query: a.query, regex: !!a.regex, word: !!a.word, cased: !!a.cased, include: a.include || '' }); };
tool('search', 'Найти текст во всех файлах проекта.', Q, ro, async a => { const r = await find(a), out = r.files.flatMap(f => f.hits.map(x => `${f.file}:${x.line}:${x.col}  ${x.text.trim()}`)); return out.length ? `Совпадений: ${r.total}${r.cut ? ' (не все)' : ''}\n${out.slice(0, 300).join('\n')}` : 'Ничего не нашлось'; });
tool('replace_all', 'Заменить текст сразу во многих файлах проекта. Сначала посмотри через search, что найдётся: одной кнопкой это не отменить.', { ...Q, 'to*': str('На что заменить. Для regex работают $1, $2') }, { lock: true, del: true }, async a => { const r = await find(a); if (!r.total) return 'Ничего не нашлось'; const x = await call('replaceAll', { query: a.query, regex: !!a.regex, word: !!a.word, cased: !!a.cased }, a.to, r.files.map(f => f.file)); return `Заменено: ${x.n}\n${x.changed.map(rel).join('\n')}`; });
tool('editor_open', 'Показать пользователю файл и строку в редакторе.', { 'path*': FILE, line: LINE, column: COL }, ro, async a => { const f = inside(a.path); if (!await call('exists', f)) fail('Такого файла нет'); await E.open(f, a.line, a.column, false); return 'Открыт'; });

tool('problems', 'Ошибки и предупреждения lua-language-server: синтаксис, неизвестные переменные и функции, лишние аргументы. Проверяй после правок.', { path: str('Только этот файл'), hints: bool('Показать и мелкие советы') }, ro, async a => {
  needProject(); const f = a.path && inside(a.path); if (!S.set.lsp || !S.set.diagnostics) fail('Проверка кода выключена в настройках (lsp, diagnostics)');
  if (lspState.text === 'Подсказки не установлены') fail('lua-language-server не установлен: вызови code_server с action=install');
  await sleep(600); await until(() => !lspState.busy && Date.now() - Math.max(0, ...checked.values()) > 700, 15000);
  const l = (f ? [f] : [...problems.keys()].sort()).flatMap(p => probs(p, a.hints)); return l.length ? cut(l.slice(0, 200).join('\n'), 40000) : 'Проблем не найдено';
});
const lspTool = (name, d, extra, run) => tool(name, d, { 'path*': FILE, 'line*': LINE, 'column*': COL, ...extra }, extra ? lock : ro, async a => run(inside(a.path), a));
lspTool('code_definition', 'Где определено имя, стоящее в этом месте кода.', null, async (f, a) => places(await query('textDocument/definition', f, point(a))));
lspTool('code_references', 'Где в проекте используется имя, стоящее в этом месте кода.', null, async (f, a) => places(await query('textDocument/references', f, { ...point(a), context: { includeDeclaration: true } })));
lspTool('code_hover', 'Тип и описание имени в этом месте кода.', null, async (f, a) => { const c = (await query('textDocument/hover', f, point(a)))?.contents; return c ? cut([c].flat().map(x => x.value ?? x).join('\n\n'), 12000) : 'Здесь нечего описывать'; });
lspTool('code_rename', 'Переименовать переменную или функцию во всём проекте.', { 'new_name*': str('Новое имя') }, async (f, a) => {
  if (!/^[A-Za-z_]\w*$/.test(a.new_name)) fail('Это не имя Lua'); const r = await query('textDocument/rename', f, { ...point(a), newName: a.new_name }); if (!r) fail('Здесь нечего переименовать');
  const by = editsByFile(r), out = []; for (const p of by.keys()) inside(p); for (const [p, l] of by) { await change(p, t => apply(t, l)); out.push(`${rel(p)}: ${l.length}`); } return `Переименовано:\n${out.join('\n')}`;
});
tool('code_symbols', 'Функции и переменные файла с номерами строк.', { 'path*': FILE }, ro, async a => { const out = [], go = (l, d) => { for (const s of l) { const r = s.range || s.location.range; out.push(`${'  '.repeat(d)}${r.start.line + 1}-${r.end.line + 1} ${s.name} ${s.detail || ''}`.trimEnd()); if (d < 2) go(s.children || [], d + 1); } }; go(await query('textDocument/documentSymbol', inside(a.path)) || [], 0); return cut(out.join('\n'), 40000) || 'Пусто'; });
tool('code_format', 'Привести код Lua в порядок: отступы и пробелы по настройкам IDE.', { 'path*': FILE }, lock, async a => { const f = inside(a.path), l = await query('textDocument/formatting', f, { options: { tabSize: S.set.tab, insertSpaces: S.set.spaces } }); if (!l) fail('Не получилось: проверь синтаксис'); const ok = await change(f, t => apply(t, l.map(e => ({ range: { startLineNumber: e.range.start.line + 1, startColumn: e.range.start.character + 1, endLineNumber: e.range.end.line + 1, endColumn: e.range.end.character + 1 }, text: e.newText })))); return ok ? 'Готово' : 'Код уже в порядке'; });
tool('code_server', 'Сервер проверки кода lua-language-server: состояние, перезапуск, установка.', { 'action*': one(['status', 'restart', 'install'], 'Что сделать') }, { net: true }, async a => { if (a.action !== 'status') await startLsp(a.action === 'install'); return lspState.text; });
tool('love_docs', 'Справка по функциям LÖVE и типам, сверенная с установленным движком: предупредит, если функции в нём нет. Ищет по имени или по словам (описания на английском).', { 'query*': str('Например love.graphics.draw, setLinearVelocity или particle emission') }, ro, async a => cut(await call('loveDocs', a.query), 30000));

const shot = async () => { const p = await call('shotTemp'), r = await req({ c: 'shot', path: p }, 6000); if (!r.ok) fail('Снимок не получился: ' + r.r); const i = await call('image', p, { max: 1280, remove: true }); return { content: [{ type: 'image', data: i.data, mimeType: 'image/png' }, { type: 'text', text: `Экран игры ${i.width}×${i.height}${i.k < 1 ? `. Картинка уменьшена: координаты для game_input умножай на ${(1 / i.k).toFixed(3)}` : ''}` }] }; };
tool('game_run', 'Сохранить файлы и запустить игру в панели IDE. Уже запущенная игра перезапустится. Ждёт несколько секунд и возвращает состояние и вывод, в том числе ошибку с местом в коде.', { wait: num('Сколько секунд смотреть на игру, по умолчанию 2', { minimum: 0, maximum: 50 }) }, lock, async a => {
  needProject(); const e = await call('engines'); if (!e.installed.some(x => x.host)) fail('Движок LÖVE не установлен: вызови engines с action=install');
  if (Game.G.on) await call('stop'); const from = seq; stats = null; lastExit = null;
  await Game.launch(); if (!Game.G.on && !lastExit) fail('Игра не запустилась: возможно, файлы не сохранились из-за правок другой программы');
  const over = () => D.brk || !Game.G.on; await until(() => over() || stats, 15000); await until(over, (a.wait ?? 2) * 1000);
  return `${shown(gameState())}\n\nКонсоль:\n${consoleText(from)}`;
});
tool('game_stop', 'Остановить игру.', {}, lock, async () => { if (!Game.G.on) return 'Игра и так не запущена'; await call('stop'); return 'Остановлена'; });
tool('game_status', 'Состояние игры: идёт, на паузе, упала; стек, FPS, время кадра, память.', {}, ro, () => gameState());
tool('game_console', 'Вывод игры: print, ошибки, stdout и stderr.', { limit: int('Сколько последних записей, по умолчанию 100', { minimum: 1, maximum: 1000 }), errors: bool('Только ошибки') }, ro, a => a.errors ? lines(log.filter(x => x.kind === 'ошибка' || x.kind === 'stderr').slice(-(a.limit || 100))) || 'Ошибок нет' : cut(consoleText(0, a.limit || 100), 60000));
tool('game_screenshot', 'Снимок экрана игры картинкой. На паузе игра продвинется на один кадр.', {}, ro, async () => { needGame(); return shot(); });
tool('game_pause', 'Пауза, продолжение или покадровый шаг.', { 'action*': one(['pause', 'resume', 'step'], 'step — нарисовать frames кадров и снова встать'), frames: int('Сколько кадров для step, по умолчанию 1', { minimum: 1, maximum: 600 }) }, {}, async a => {
  needGame(); if (D.brk) fail('Игра стоит в отладчике, используй debug_step');
  if (a.action === 'step') { if (!Game.G.paused) { Game.pause(true); await until(() => Game.G.paused, 2000); } const n = a.frames || 1, f = stats?.frame || 0; call('game', { c: 'step', n }); await until(() => D.brk || stats?.frame >= f + n, 1000 + n * 50); } else { const v = a.action === 'pause'; if (Game.G.paused !== v) Game.pause(v); await until(() => Game.G.paused === v, 2000); }
  return gameState();
});
// LÖVE не ругается на неверное имя, а запоминает его вместо настоящей клавиши, поэтому проверяем сами
const KEYS = new Set('space up down left right home end pageup pagedown insert backspace tab clear return delete numlock capslock scrolllock rshift lshift rctrl lctrl ralt lalt rgui lgui mode pause escape help printscreen sysreq menu application power undo kpenter appback appsearch apphome appforward apprefresh'.split(' ').concat([...'0123456789.,/*-+='].map(c => 'kp' + c), Array.from({ length: 24 }, (_, i) => 'f' + (i + 1)))), ALIAS = { ' ': 'space', enter: 'return', esc: 'escape', ctrl: 'lctrl', shift: 'lshift', alt: 'lalt', del: 'delete' };
const keyName = k => { k = ALIAS[k.toLowerCase()] || k.toLowerCase(); return KEYS.has(k) || [...k].length === 1 ? k : fail(`Нет клавиши «${k}». Примеры: a, 1, space, return, escape, left, lshift, f1, kp0`); };
const act = (type, props, need = []) => ({ type: 'object', properties: { type: { type: 'string', enum: type }, ...props }, required: ['type', ...need], additionalProperties: false });
tool('game_input', 'Поиграть: нажать клавиши, подвигать мышь, щёлкнуть. Действия идут по очереди, время игровое. key — нажать и отпустить (seconds — сколько держать), key_down и key_up — чтобы держать несколько клавиш сразу, text — ввод текста, move, click, drag, wheel, wait. Координаты — в точках экрана игры, как на снимке. Если в параметрах включено касание (touch), щелчки приходят касаниями.', { 'actions*': arr(act(['key', 'key_down', 'key_up', 'text', 'move', 'click', 'drag', 'wheel', 'wait'], { key: str('Клавиша LÖVE: space, left, a, return, lshift'), seconds: num('Сколько держать или ждать'), text: str('Текст для text'), x: num('x, у wheel — прокрутка вбок'), y: num('y, у wheel — прокрутка вверх (+) или вниз (−)'), x2: num('Куда тянуть, x'), y2: num('Куда тянуть, y'), button: int('Кнопка мыши: 1 левая, 2 правая, 3 средняя') }), 'Например [{"type":"key","key":"right","seconds":1},{"type":"key","key":"space"}]'), screenshot: bool('Вернуть снимок экрана после всех действий') }, {}, async a => {
  needGame(); if (D.brk) fail('Игра стоит в отладчике, ввод до неё не дойдёт'); if (Game.G.paused) fail('Игра на паузе: сначала game_pause с action=resume');
  const l = [], wait = t => { l.push({ k: 'wait', t }); time += t; }; let time = 0;
  for (const [n, x] of a.actions.entries()) {
    if (x.key !== undefined) x.key = keyName(x.key); const has = (...k) => { for (const f of k) if (x[f] === undefined) fail(`Действие ${n + 1} (${x.type}): не хватает ${f}`); }, b = x.button || 1, t = Math.max(0, Math.min(30, x.seconds ?? .06));
    if (x.type === 'key') { has('key'); l.push({ k: 'down', key: x.key }); wait(t); l.push({ k: 'up', key: x.key }); wait(.02); }
    if (x.type === 'key_down' || x.type === 'key_up') { has('key'); l.push({ k: x.type.slice(4), key: x.key }); }
    if (x.type === 'text') { has('text'); for (const c of x.text) l.push({ k: 'text', s: c }); }
    if (x.type === 'move') { has('x', 'y'); l.push({ k: 'move', x: x.x, y: x.y }); wait(.02); }
    if (x.type === 'click') { has('x', 'y'); l.push({ k: 'move', x: x.x, y: x.y }); wait(.02); l.push({ k: 'mdown', b, x: x.x, y: x.y }); wait(t); l.push({ k: 'mup', b, x: x.x, y: x.y }); wait(.02); }
    if (x.type === 'drag') { has('x', 'y', 'x2', 'y2'); const d = x.seconds ?? .3, k = 12; l.push({ k: 'move', x: x.x, y: x.y }); wait(.02); l.push({ k: 'mdown', b, x: x.x, y: x.y }); for (let i = 1; i <= k; i++) { wait(d / k); l.push({ k: 'move', x: x.x + (x.x2 - x.x) * i / k, y: x.y + (x.y2 - x.y) * i / k }); } wait(.02); l.push({ k: 'mup', b, x: x.x2, y: x.y2 }); wait(.02); }
    if (x.type === 'wheel') l.push({ k: 'wheel', x: x.x || 0, y: x.y || 0 });
    if (x.type === 'wait') { has('seconds'); wait(t); }
  }
  wait(.05); if (time / S.set.run.speed > 50) fail('Слишком долго: за один вызов не больше 50 секунд');
  const from = seq, r = await Promise.race([req({ c: 'input', list: l }, time / S.set.run.speed * 1000 + 5000), until(() => D.brk, time / S.set.run.speed * 1000 + 5000).then(() => ({ ok: true, brk: 1 }))]);
  if (!r.ok) fail(String(r.r)); const said = `${shown(gameState())}${seq > from ? `\n\nКонсоль за это время:\n${consoleText(from)}` : ''}`;
  if (a.screenshot && !D.brk && Game.G.on) { const s = await shot(); return { content: [...s.content, { type: 'text', text: said }] }; } return said;
});
const tree = (l, d = 0) => (l || []).map(v => `${'  '.repeat(d)}${v.src && !d ? `${v.src}: ` : ''}${v.n ? v.n + ' = ' : ''}${v.v}${v.c ? '\n' + tree(v.c, d + 1) + (v.total > v.c.length ? `\n${'  '.repeat(d + 1)}…ещё ${v.total - v.c.length}` : '') : ''}`.trimEnd()).join('\n');
const FRAME = int('Номер функции в стеке, когда игра стоит в отладчике или на ошибке. 1 — самая верхняя', { minimum: 1 }), DEPTH = int('Насколько глубоко раскрывать таблицы, по умолчанию 1', { minimum: 0, maximum: 5 });
const inspect = async m => { needGame(); const r = await req({ c: 'inspect', frame: inBreak(), ...m }, 8000); if (!r.ok) fail(String(r.r).replace(/^\[string "консоль"\]:\d+: |^консоль:\d+: /, '')); return r.r; };
tool('game_eval', 'Выполнить код Lua внутри запущенной игры: узнать или изменить любые переменные, вызвать функцию. Видны и глобальные переменные, и local из главных файлов. Возвращает значение и то, что код напечатал.', { 'code*': str('Например player.x или enemies = {} или return #bullets, score'), depth: DEPTH, frame: FRAME }, { del: true }, async a => { const from = seq, r = await inspect({ code: a.code, depth: a.depth ?? 1, ...(a.frame && { frame: a.frame }) }); return cut(tree(r.values) || 'Выполнено, значения нет', 60000) + (seq > from ? `\n\nКонсоль:\n${consoleText(from)}` : ''); });
tool('game_vars', 'Переменные игры: local-переменные файлов и глобальные. Когда игра стоит в отладчике или на ошибке — переменные выбранной функции стека.', { depth: DEPTH, frame: FRAME }, ro, async a => { const r = await inspect({ depth: a.depth ?? 1, ...(a.frame && { frame: a.frame }) }), out = [['local-переменные', r.locals], ['Внешние (upvalue)', r.up], ['Файлы игры', r.file], ['Глобальные', r.globals]].filter(x => x[1]?.length).map(([t, l]) => `## ${t}\n${tree(l)}`); return cut(out.join('\n\n') || 'У игры нет своих переменных', 60000); });
const RUN = { speed: num('Скорость времени: 0.1, 0.25, 0.5, 1, 2, 4'), size: str('Размер экрана, например 1280x720. Пусто — как в игре'), mode: one(['auto', 'scale', 'fill', 'native'], 'Как вписать игру в панель'), mute: bool('Без звука'), fpscap: int('Предел FPS, 0 — нет'), touch: bool('Мышь как касание'), os: one(['', 'Android', 'iOS', 'Windows', 'Linux', 'OS X'], 'Что вернёт love.system.getOS()'), renderer: one(['auto', 'vulkan', 'opengl', 'opengles'], 'Видеодрайвер'), args: str('Аргументы запуска'), env: str('Переменные среды, ИМЯ=значение по строкам'), jit: bool('JIT-компилятор'), onerror: bool('Останавливать игру на ошибке, чтобы видеть переменные'), window: bool('Игра в отдельном окне'), smooth: bool('Сглаживать при масштабе'), integer: bool('Целый масштаб для пиксель-арта'), gfxdebug: bool('Отладочный слой видеодрайвера') };
tool('game_options', 'Параметры запуска: скорость, размер экрана (проверить телефон), система, видеодрайвер, аргументы. Без параметров — показать текущие.', RUN, {}, a => {
  if (a.speed !== undefined && ![.1, .25, .5, 1, 2, 4].includes(a.speed)) fail('speed: 0.1, 0.25, 0.5, 1, 2 или 4'); if (a.size && !/^\d{2,4}x\d{2,4}$/.test(a.size)) fail('size пиши как 1280x720');
  const again = Game.setRun(a); return `${shown(S.set.run)}${again ? '\nЧасть параметров подействует после game_run' : ''}`;
});

const bpText = () => S.bps.map(b => `${b.f}:${b.l}${b.c ? ` если ${b.c}` : ''}${b.off ? ' (выключена)' : ''}`).join('\n') || 'Точек останова нет';
tool('breakpoints', 'Точки останова: игра встанет перед этой строкой, и будут видны все переменные. Работают и в уже запущенной игре.', { 'action*': one(['list', 'add', 'remove', 'clear'], 'Что сделать'), path: FILE, line: LINE, condition: str('Останавливаться, только если выражение истинно, например player.hp <= 0') }, {}, async a => {
  needProject(); if (a.action === 'clear') { S.bps.length = 0; fire('bps'); } else if (a.action !== 'list') {
    if (!a.path || !a.line) fail('Нужны path и line'); const f = rel(inside(a.path)), i = S.bps.findIndex(b => b.f === f && b.l === a.line);
    if (a.action === 'remove') { if (i < 0) fail('Здесь нет точки останова'); S.bps.splice(i, 1); } else { if (a.line > (await text(abs(f))).split('\n').length) fail('В файле нет такой строки'); if (i >= 0) S.bps.splice(i, 1); S.bps.push({ f, l: a.line, c: a.condition || undefined }); } fire('bps');
  } return bpText();
});
tool('debug_step', 'Когда игра стоит в отладчике: continue — продолжить, next — следующая строка, step — войти в функцию, out — выйти из функции. wait_break — просто дождаться остановки на точке.', { 'mode*': one(['continue', 'next', 'step', 'out', 'wait_break'], 'Что сделать'), wait: num('Сколько секунд ждать следующей остановки, по умолчанию 2', { minimum: 0, maximum: 50 }) }, {}, async a => {
  needGame(); const was = D.brk; if (a.mode === 'wait_break') { if (!was) await until(() => D.brk || !D.run, (a.wait ?? 20) * 1000); } else { if (!was) fail('Игра сейчас не стоит. Поставь breakpoints или вызови с mode=wait_break'); step(a.mode); await until(() => D.brk && D.brk !== was || !D.run, (a.wait ?? 2) * 1000); }
  if (!D.brk) return gameState(); const r = await inspect({ depth: 1 }); return `${shown(gameState())}\n\nПеременные верхней функции:\n${tree([...(r.locals || []), ...(r.up || [])]) || 'нет'}`;
});
tool('game_profile', 'Замерить, какие функции и строки съедают время кадра.', { seconds: num('Длина замера, по умолчанию 3', { minimum: .5, maximum: 40 }) }, ro, async a => {
  needGame(); if (D.brk || Game.G.paused) fail('Игра стоит, замерять нечего'); prof = null; call('game', { c: 'prof', on: true }); await until(() => D.brk || !D.run, (a.seconds || 3) * 1000); call('game', { c: 'prof', on: false }); await until(() => prof && !prof.on, 4000);
  const p = prof; if (!p?.n) fail('Замеров нет: ' + (log.at(-1)?.text || 'игра закрылась')); const pc = c => (100 * c / p.n).toFixed(1) + '%', skip = /bridge\.lua|boot\.lua/;
  return `Замеров: ${p.n}\nФункции (всего / сама):\n${p.fn.filter(f => !skip.test(f.n)).slice(0, 25).map(f => `${pc(f.total)} / ${pc(f.self)}  ${f.n}`).join('\n')}\n\nГорячие строки:\n${p.line.slice(0, 20).map(f => `${pc(f.c)}  ${f.n}`).join('\n')}\n\n${shown(gameState())}`;
});

tool('build', 'Собрать игру под другие системы. Всё нужное IDE скачает сама, первый раз это долго. Android SDK и Xcode не нужны.', { 'targets*': arr(one(['love', 'linux-x64', 'linux-arm64', 'linux-ia32', 'win-x64', 'win-arm64', 'win-ia32', 'macos', 'android']), 'Под что собирать'), wait: num('Сколько секунд ждать, по умолчанию 45', { minimum: 0, maximum: 55 }) }, { net: true }, async a => {
  needProject(); if (!a.targets.length) fail('Выбери, что собрать'); if (building && !building.done) fail(`Сборка уже идёт: job с id=${building.id}`); if (!await E.saveAll(true)) fail('Не все файлы сохранились');
  building = job('Сборка', async j => { await call('build', a.targets); if (j.bad) fail('Собралось не всё'); }); return report(building, a.wait ?? 45);
});
tool('install_apk', 'Поставить собранный .apk на телефон, подключённый по USB, и запустить.', { 'path*': str('Путь к .apk, например builds/Game.apk') }, { net: true }, async a => { const f = inside(a.path); return report(job('Установка', async () => `Игра запущена на устройстве ${await call('installApk', f)}`), 50); });
tool('engines', 'Движок LÖVE: list — что установлено и что есть на GitHub, check — обновить список, install — скачать (без version — самый новый), use — выбрать для проекта (version или latest), remove — удалить с диска, build32 — собрать 32-битный движок в docker (10–20 минут).', { 'action*': one(['list', 'check', 'install', 'use', 'remove', 'build32'], 'Что сделать'), version: str('Номер сборки (sha) или его начало'), target: one(['linux-ia32', 'win-ia32'], 'Для build32') }, { net: true, lock: true, del: true }, async a => {
  if (a.action === 'check' || a.action === 'install' && !a.version) await call('checkEngines');
  const e = await call('engines'), have = e.installed.filter(x => x.host), all = [...(e.remote?.list || []), ...e.installed], pick = list => { if (!/^[0-9a-f]{6,40}$/.test(a.version || '')) fail('Нужен version, хотя бы 6 знаков'); return list.find(x => x.sha.startsWith(a.version))?.sha || fail('Такой сборки нет в списке'); };
  if (a.action === 'install') { const sha = a.version ? pick(all) : e.remote.list[0]?.sha || fail('Список сборок пуст'); return report(job('Движок', async () => { await call('installEngine', sha); fire('engine'); return `Установлен ${sha}`; }), 50); }
  if (a.action === 'use') { needProject(); S.config = await call('saveConfig', { engine: a.version === 'latest' ? 'latest' : pick(have) }); fire('engine'); return `Движок проекта: ${S.config.engine}`; }
  if (a.action === 'remove') { const sha = pick(e.installed); if (have.length < 2 && have[0]?.sha === sha) fail('Это единственный движок'); if (Game.G.on) fail('Сначала останови игру'); await call('removeEngine', sha); fire('engine'); return 'Удалён'; }
  if (a.action === 'build32') { if (!a.target) fail('Нужен target'); if (!have[0]) fail('Сначала установи обычный движок'); const j = job('Сборка движка', () => call('build32', a.target, S.config?.engine?.length === 40 ? S.config.engine : have[0].sha).then(() => { Side.paintEngines(); return 'Готово'; })); j.b32 = true; return report(j, 20); }
  return { project_uses: S.config?.engine, installed: have.map(x => `${x.sha} ${x.date.slice(0, 10)}`), ia32: e.ia32, github: (e.remote?.list || []).slice(0, 15).map(x => `${x.sha.slice(0, 12)} ${x.date.slice(0, 10)} ${x.title}`) };
});

tool('terminal_run', 'Выполнить команду в папке проекта: git, скрипты, установка библиотек, обработка картинок и звука. Команда love запускает движок IDE. В Linux это bash, в Windows PowerShell. Вопросов команда задать не сможет. Долгая команда продолжит работать в фоне, её вывод смотри через job.', { 'command*': str('Команда'), folder: str('Папка от корня проекта'), wait: num('Сколько секунд ждать, по умолчанию 30', { minimum: 0, maximum: 55 }) }, { net: true, del: true }, async a => { if (S.root) await E.saveAll(true); return report(shell(a.command, a.folder ? inside(a.folder, true) : S.root || undefined), a.wait ?? 30); });
tool('job', 'Долгое дело (сборка, скачивание, команда): дождаться и прочитать новый вывод, остановить команду. Без id — список.', { id: int('Номер дела'), stop: bool('Остановить (только команды terminal_run)'), wait: num('Сколько секунд ждать, по умолчанию 30', { minimum: 0, maximum: 55 }) }, {}, async a => {
  if (!a.id) return [...jobs.values()].map(j => `${j.id}: ${j.title}, ${j.done ? j.ok ? 'готово' : 'не получилось' : 'идёт'}`).join('\n') || 'Дел нет';
  const j = jobs.get(a.id) || fail('Такого дела нет'); if (a.stop) { if (j.done) return 'Уже закончилось'; if (!j.stop) fail('Это дело остановить нельзя'); await j.stop(); await Promise.race([j.end, sleep(3000)]); return `Остановлено\n${j.out.slice(j.read)}`; } return report(j, a.wait ?? 30);
});
tool('terminal_open', 'Открыть для пользователя новую вкладку терминала в IDE.', { folder: str('Папка от корня проекта') }, {}, async a => { needProject(); ide.showPanel('term', false); await newTerm(a.folder ? inside(a.folder, true) : undefined); return 'Открыт'; });
const PANELS = ['files', 'search', 'debug', 'build', 'engine', 'term', 'console', 'problems', 'prof'];
tool('show_panel', 'Показать пользователю панель IDE.', { 'panel*': one(PANELS, 'Слева: files, search, debug, build, engine. Снизу: term, console, problems, prof') }, ro, a => { PANELS.indexOf(a.panel) < 5 ? ide.showSide(a.panel) : ide.showPanel(a.panel, false); return 'Показана'; });
// сам себя включать, выключать и читать ключи агент не должен
const HIDDEN = ['mcp', 'mcpPort', 'mcpFollow', 'githubToken', 'run', 'shell'];
tool('settings', 'Настройки IDE: тема, шрифт, отступы, автосохранение, горячая замена, проверка Lua. Без set — прочитать. Меняй, только если об этом просит пользователь.', { set: { type: 'object', description: 'Что поменять, например {"tab":4,"theme":"day"}' } }, lock, a => {
  for (const [k, v] of Object.entries(a.set || {})) { if (!(k in DEFAULTS) || HIDDEN.includes(k)) fail(`Настройки «${k}» нет или её меняет только пользователь`); if (typeof v !== typeof DEFAULTS[k]) fail(`${k}: нужен тип ${typeof DEFAULTS[k]}`); }
  for (const [k, v] of Object.entries(a.set || {})) ide.setting(k, v);
  return Object.fromEntries(Object.keys(DEFAULTS).filter(k => !HIDDEN.includes(k)).map(k => [k, S.set[k]]));
});

/* ---- вызовы ---- */
function validate(t, args) {
  const { properties: P, required = [] } = t.def.inputSchema, a = {};
  for (const k of required) if (args[k] === undefined || args[k] === null) fail(`Не хватает параметра ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const p = P[k]; if (!p) fail(`Нет параметра «${k}». Есть: ${Object.keys(P).join(', ') || 'никаких'}`); if (v === null || v === undefined) continue;
    let x = v; if ((p.type === 'number' || p.type === 'integer') && typeof x === 'string' && x.trim()) x = Number(x); if (p.type === 'boolean' && /^(true|false)$/.test(x)) x = String(x) === 'true'; if ((p.type === 'array' || p.type === 'object') && typeof x === 'string') try { x = JSON.parse(x); } catch { /* ошибка ниже */ }
    const is = Array.isArray(x) ? 'array' : typeof x; if (p.type === 'integer' ? !Number.isInteger(x) : p.type === 'number' ? !Number.isFinite(x) : is !== p.type) fail(`${k}: нужен тип ${p.type}`);
    if (p.enum && !p.enum.includes(x)) fail(`${k}: одно из ${p.enum.join(', ')}`); if (x < p.minimum) fail(`${k}: не меньше ${p.minimum}`); if (x > p.maximum) fail(`${k}: не больше ${p.maximum}`);
    if (p.type === 'array') for (const i of x) { if (p.items.type === 'object' ? !i || typeof i !== 'object' : typeof i !== p.items.type) fail(`${k}: неверный элемент списка`); if (p.items.enum && !p.items.enum.includes(i)) fail(`${k}: одно из ${p.items.enum.join(', ')}`); const e = p.items.properties; if (e) { for (const f in i) if (!e[f]) fail(`${k}: нет поля «${f}». Есть: ${Object.keys(e).join(', ')}`); else if (i[f] !== null && typeof i[f] !== (e[f].type === 'integer' ? 'number' : e[f].type)) fail(`${k}: поле ${f} должно быть ${e[f].type}`); else if (e[f].enum && !e[f].enum.includes(i[f])) fail(`${k}: ${f} — одно из ${e[f].enum.join(', ')}`); for (const f of p.items.required || []) if (i[f] === undefined) fail(`${k}: не хватает поля ${f}`); } }
    a[k] = x;
  }
  return a;
}
// правки идут по одной, даже если агент прислал их разом
let queue = Promise.resolve();
const inTurn = f => { const p = queue.then(f, f); queue = p.catch(() => {}); return p; };
async function run(name, args) {
  if (name === '$list') return T.map(t => t.def);
  if (name === '$about') return `LoveIDE — среда для игр на LÖVE 12 (Lua). Ты работаешь в той же IDE, что открыта у пользователя: он видит твои правки и игру. Начни с инструмента guide, затем ide_status. Обычный круг: file_read и file_edit → problems → game_run → game_screenshot и game_input → исправить → build. Файлы проекта правь через file_edit и file_write, а не через терминал: тогда правки видны в редакторе и отменяются.${S.root ? ` Сейчас открыт проект ${S.root}.` : ' Проект ещё не открыт.'}`;
  const t = T.find(t => t.name === name); if (!t) return { unknown: true };
  const row = paint(name, args), from = Date.now();
  try {
    const a = validate(t, args), r = await (t.lock ? inTurn(() => t.run(a)) : t.run(a)), out = r?.content ? r : { content: [{ type: 'text', text: shown(r) }] };
    row(true, out.content.map(c => c.type === 'image' ? '[картинка]' : c.text).join(' '), Date.now() - from); return out;
  } catch (e) { row(false, e.message, Date.now() - from); return { content: [{ type: 'text', text: e.message }], isError: true }; }
}
on('mcp-call', async m => { let r; try { r = await run(m.name, m.args || {}); } catch (e) { console.error(e); r = { content: [{ type: 'text', text: e.message }], isError: true }; } call('mcpReply', m.id, r); });

/* ---- журнал: пользователь видит всё, что делает агент ---- */
let box, stick = true;
export function buildAgent() { box = h('div.log', { onscroll: () => { if (box.clientHeight) stick = box.scrollTop + box.clientHeight > box.scrollHeight - 30; } }, h('div.empty', 'Здесь будет видно всё, что делает ИИ-агент.')); box.style.flex = 1;
  new ResizeObserver(() => { if (stick) box.scrollTop = box.scrollHeight; }).observe(box);
  return h('div', { style: 'display:flex;flex-direction:column' }, box); }
const brief = a => Object.entries(a || {}).map(([k, v]) => `${k}: ${(typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ').slice(0, 140)}`).join(', ');
function paint(name, args) {
  if (!box) return () => {}; box.querySelector('.empty')?.remove();
  const res = h('span.dim', ' …'), at = h('span.at', { style: 'cursor:default' }, new Date().toLocaleTimeString('ru'));
  box.append(h('div.l', h('span.tx', h('b', { style: 'color:var(--blue)' }, name), ' ' + brief(args), res), at)); while (box.childElementCount > 500) box.firstChild.remove(); if (stick) box.scrollTop = box.scrollHeight;
  return (ok, text, ms) => { const s = text.replace(/\s+/g, ' ').trim(); res.className = ok ? 'dim' : 'err'; res.textContent = ` → ${s.slice(0, 220)}${s.length > 220 ? '…' : ''}`; res.title = text.slice(0, 3000); if (ms > 1000) at.textContent += ` · ${(ms / 1000).toFixed(1)} с`; if (stick) box.scrollTop = box.scrollHeight; };
}

/* ---- включение ---- */
on('mcp-state', s => { const met = s.client && s.client.name !== mcp.client?.name; mcp = s; fire('mcp-ui'); if (met) toast(`Подключился ИИ-агент: ${s.client.name}`, 'love'); });
export async function applyMcp() { mcp = await call('mcpSet', S.set.mcp, S.set.mcpPort); fire('mcp-ui'); return mcp; }
export async function setupAgent(o) { ide = o; if (S.set.mcp) { const s = await applyMcp(); if (s.error) toast('ИИ-агенты не смогут подключиться: ' + s.error, 'error'); } }
/** Что вставить в настройки агента: [название, пояснение, текст]. */
export function connectWays({ url, token }) {
  const key = `Bearer ${token}`, json = o => JSON.stringify(o, null, 2), headers = { Authorization: key };
  return [['Claude Code', 'Выполни в терминале один раз:', `claude mcp add --scope user --transport http loveide ${url} --header "Authorization: ${key}"`],
    ['Codex', 'Добавь в файл ~/.codex/config.toml:', `[mcp_servers.loveide]\nurl = "${url}"\nhttp_headers = { Authorization = "${key}" }`],
    ['Cursor', 'Добавь в файл ~/.cursor/mcp.json:', json({ mcpServers: { loveide: { url, headers } } })],
    ['VS Code', 'Добавь в файл mcp.json (команда «MCP: Open User Configuration»):', json({ servers: { loveide: { type: 'http', url, headers } } })],
    ['Gemini CLI', 'Добавь в файл ~/.gemini/settings.json:', json({ mcpServers: { loveide: { httpUrl: url, headers } } })],
    ['Другой агент', 'Нужен агент с поддержкой MCP по HTTP (Streamable HTTP). Адрес и заголовок:', `${url}\nAuthorization: ${key}`]];
}
