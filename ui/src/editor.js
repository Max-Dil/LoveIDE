// Вкладки и редактор кода.
import { monaco, langOf } from './monaco.js';
import { call, on, fire, h, icon, btn, fill, base, dir, toast, guard, ask, menu, fileIcon, debounce, projUrl, size, plural } from './util.js';
import { S, rel, abs, saveSettings, kb } from './store.js';
import { track, filesChanged } from './lsp.js';

let ed, list, crumbs, codeBox, viewer, hello, deco, tabs = [], cur = null, closed = [];
const tabOf = p => tabs.find(t => t.path === p);
export const current = () => cur, openTabs = () => tabs, editor = () => ed;

export function buildEditor() {
  list = h('div.list', { onwheel: e => { list.scrollLeft += e.deltaY; } });
  crumbs = h('div.crumbs'); codeBox = h('div#code'); viewer = h('div#viewer');
  const key = (k, t) => [h('kbd', kb(k)), h('span', t)];
  hello = h('div.hello', h('img', { src: 'logo.png', alt: '' }), h('div', 'Открой файл слева или начни с поиска'), h('div.keys', key('Ctrl+P', 'найти файл'), key('F5', 'запустить игру'), key('Ctrl+Shift+P', 'все команды'), key('Ctrl+Shift+F', 'искать по проекту')));
  const el = h('div#edit.card', h('div.tabs', list, h('div.acts', btn('edit', 'Правка: вхождения, курсоры, строки', e => editMenu(e.currentTarget)), btn('wand', 'Привести код в порядок (Shift+Alt+F)', () => act('editor.action.formatDocument')), btn('more', 'Ещё', e => more(e.currentTarget)))), crumbs, hello, codeBox, viewer);
  ed = monaco.editor.create(codeBox, { ...options(), model: null, automaticLayout: true, glyphMargin: true, contextmenu: true, padding: { top: 8, bottom: 80 }, scrollBeyondLastLine: false, fixedOverflowWidgets: false, renderLineHighlight: 'all', suggest: { showWords: true, preview: true, localityBonus: true }, quickSuggestions: { other: true, strings: true, comments: false }, bracketPairColorization: { enabled: S.set.brackets }, colorDecorators: true, linkedEditing: true, dropIntoEditor: { enabled: false } });
  deco = ed.createDecorationsCollection();
  ed.onDidChangeCursorSelection(e => { if (cur) cur.pos = ed.getPosition(); cursorInfo(); });
  // среднюю кнопку Linux тратит на вставку выделенного: это мешает выделять столбцом
  for (const n of ['mouseup', 'auxclick']) codeBox.addEventListener(n, e => { if (e.button === 1 && S.set.middle !== 'paste') e.preventDefault(); }, true);
  // клавиши как в VS Code для Windows
  const { KeyMod: M, KeyCode: K } = monaco, k = (keybinding, command) => ({ keybinding, command, when: 'editorTextFocus' });
  monaco.editor.addKeybindingRules([
    k(M.CtrlCmd | M.Alt | K.UpArrow, 'editor.action.insertCursorAbove'), k(M.CtrlCmd | M.Alt | K.DownArrow, 'editor.action.insertCursorBelow'),
    k(M.Shift | M.Alt | K.UpArrow, 'editor.action.copyLinesUpAction'), k(M.Shift | M.Alt | K.DownArrow, 'editor.action.copyLinesDownAction'),
    ...[['UpArrow', 'Up'], ['DownArrow', 'Down'], ['LeftArrow', 'Left'], ['RightArrow', 'Right'], ['PageUp', 'PageUp'], ['PageDown', 'PageDown']].map(([a, b]) => k(M.CtrlCmd | M.Shift | M.Alt | K[a], 'cursorColumnSelect' + b)),
  ]);
  ed.onMouseDown(e => { if (cur && e.target.type === 2 && /\.lua$/.test(cur.path)) { if (!e.event.leftButton) return; toggleBp(cur.path, e.target.position.lineNumber); } });
  ed.onContextMenu(e => { if (cur && e.target.type === 2 && /\.lua$/.test(cur.path)) { e.event.preventDefault(); e.event.stopPropagation(); fire('bp-menu', { x: e.event.browserEvent.clientX, y: e.event.browserEvent.clientY, path: cur.path, line: e.target.position.lineNumber }); } });
  const hint = ed.createDecorationsCollection();
  ed.onMouseMove(e => hint.set(cur && e.target.type === 2 && /\.lua$/.test(cur.path) ? [{ range: new monaco.Range(e.target.position.lineNumber, 1, e.target.position.lineNumber, 1), options: { glyphMarginClassName: 'bp-hint' } }] : []));
  ed.onMouseLeave(() => hint.clear());
  ed.onDidBlurEditorText(() => { if (S.set.autosave === 'blur') saveAll(true); });
  // Ctrl+щелчок по функции из другого файла открывает его вкладку
  monaco.editor.registerEditorOpener({ openCodeEditor(_, res, sel) { open(res.path, sel?.startLineNumber || sel?.lineNumber, sel?.startColumn || sel?.column); return true; } });
  show();
  return el;
}
export function options() {
  const s = S.set;
  return { theme: s.theme, fontFamily: `'${s.font}', 'JetBrains Mono', monospace`, fontSize: s.fontSize, lineHeight: s.lineHeight, fontLigatures: s.ligatures, tabSize: s.tab, insertSpaces: s.spaces, detectIndentation: false, wordWrap: s.wrap ? 'on' : 'off', minimap: { enabled: s.minimap, renderCharacters: false }, renderWhitespace: s.whitespace ? 'all' : 'selection', stickyScroll: { enabled: s.stickyScroll }, smoothScrolling: s.smooth, cursorSmoothCaretAnimation: s.smooth ? 'on' : 'off', cursorStyle: s.cursor, cursorBlinking: 'smooth', lineNumbers: s.lineNumbers, guides: { indentation: s.guides, bracketPairs: s.guides ? 'active' : false }, inlayHints: { enabled: s.inlay || s.luaTypes ? 'on' : 'off' },
    selectionClipboard: s.middle === 'paste', multiCursorModifier: s.multiMod, mouseWheelZoom: s.wheelZoom, autoClosingBrackets: s.autoClose ? 'languageDefined' : 'never', autoClosingQuotes: s.autoClose ? 'languageDefined' : 'never', autoSurround: s.surround ? 'languageDefined' : 'never', dragAndDrop: s.dragText,
    find: { seedSearchStringFromSelection: 'always', autoFindInSelection: 'multiline', loop: true } };
}
export function applyOptions() { ed.updateOptions(options()); monaco.editor.setTheme(S.set.theme); for (const t of tabs) t.model?.updateOptions({ tabSize: S.set.tab, insertSpaces: S.set.spaces }); }
export const act = id => { ed.focus(); const a = ed.getAction(id); return a ? a.run() : ed.trigger('ide', id, null); };

const opening = new Map();
export function open(path, line, col, focus = true) {
  path = abs(path);
  const t = tabOf(path);
  if (t) { activate(t, line, col, focus); return Promise.resolve(t); }
  if (!opening.has(path)) opening.set(path, load(path).finally(() => opening.delete(path)));
  return opening.get(path).then(t => { if (t) activate(t, line, col, focus); return t; });
}
async function load(path) {
  let r;
  try { r = await call('read', path); } catch (e) { toast(e.message, 'error'); return; }
  const t = { path, binary: r.binary, size: r.size, mtime: r.mtime, ro: !path.startsWith(S.root + '/') };
  if (!r.binary) {
    const u = monaco.Uri.file(path);
    t.model = monaco.editor.getModel(u) || monaco.editor.createModel(r.text, langOf(path), u); t.model.updateOptions({ tabSize: S.set.tab, insertSpaces: S.set.spaces });
    if (t.model.getValue() !== r.text) t.model.setValue(r.text);
    t.saved = t.model.getAlternativeVersionId();
    t.model.onDidChangeContent(() => { mark(t); if (S.set.autosave === 'delay') autosave(); });
    t.bp = [];
    track(t.model);
  }
  const i = cur ? tabs.indexOf(cur) + 1 : tabs.length;
  tabs.splice(i, 0, t);
  return t;
}
const autosave = debounce(() => saveAll(true), 900);
const dirty = t => t.model && t.model.getAlternativeVersionId() !== t.saved;
export const anyDirty = () => tabs.filter(dirty);
function mark(t) { const d = dirty(t); if (d !== t.wasDirty) { t.wasDirty = d; renderTabs(); } }

function activate(t, line, col, focus) {
  if (cur && cur !== t && cur.model) cur.view = ed.saveViewState();
  const change = cur !== t;
  cur = t;
  if (change) show();
  if (t.model) {
    if (line) { ed.revealLineInCenterIfOutsideViewport(line); ed.setPosition({ lineNumber: line, column: col || 1 }); }
    if (focus) ed.focus();
  }
}
function show() {
  const t = cur;
  hello.style.display = t ? 'none' : ''; codeBox.style.display = t?.model ? '' : 'none'; viewer.style.display = t && !t.model ? '' : 'none'; crumbs.style.display = t ? '' : 'none';
  viewer.textContent = '';
  if (t?.model) { ed.setModel(t.model); ed.updateOptions({ readOnly: !!t.ro }); if (t.view) ed.restoreViewState(t.view); paintBps(t); } else { ed.setModel(null); if (t) preview(t); }
  if (t) { const p = t.ro ? [t.path] : rel(t.path).split('/'); fill(crumbs, p.flatMap((x, i) => i ? [icon('chevron'), h('span', x)] : [h('span', x)]), t.ro && h('span', '· только чтение')); }
  paintMarks(); renderTabs(); cursorInfo(); fire('tab', t); session();
}
function preview(t) {
  const u = projUrl(t.path) + '?' + Date.now(), info = x => h('div.dim', [size(t.size), x].filter(Boolean).join(' · '));
  if (/\.(png|jpe?g|gif|webp|bmp|ico)$/i.test(t.path)) {
    let z = 1; const im = h('img', { src: u, alt: base(t.path), draggable: false }), note = info(), box = h('div.checker', im);
    im.onload = () => { const w = im.naturalWidth, hh = im.naturalHeight; z = Math.min(1, (viewer.clientWidth - 60) / w, (viewer.clientHeight - 90) / hh); if (w <= 64) z = Math.max(1, Math.floor(256 / w)); set(); note.textContent = `${w} × ${hh} · ${size(t.size)} · колесо мыши меняет масштаб`; };
    const set = () => { im.style.width = im.naturalWidth * z + 'px'; im.style.imageRendering = z > 1 ? 'pixelated' : 'auto'; };
    box.onwheel = e => { e.preventDefault(); z = Math.max(.05, Math.min(40, z * (e.deltaY < 0 ? 1.2 : 1 / 1.2))); set(); };
    viewer.append(box, note);
  } else if (/\.(ogg|mp3|wav|flac)$/i.test(t.path)) viewer.append(icon('music', 'c-orange'), h('b', base(t.path)), h('audio', { controls: true, src: u }), info());
  else if (/\.(ttf|otf|woff2?)$/i.test(t.path)) {
    const f = new FontFace('Просмотр', `url("${u}")`);
    f.load().then(() => { document.fonts.add(f); viewer.append(h('div.fontshow', { style: "font-family:'Просмотр'" }, [64, 36, 22, 15].map(s => h('div', { style: `font-size:${s}px` }, 'Съешь ещё этих мягких булок. LÖVE 0123'))), info()); }, () => viewer.append(h('div', 'Шрифт не открывается'), info()));
  } else viewer.append(icon('file', 'c-dim'), h('b', base(t.path)), info(), h('div.dim', 'Этот файл не текстовый'), h('button', { onclick: () => call('openPath', t.path) }, 'Открыть в другой программе'));
}
function renderTabs() {
  const same = {}; for (const t of tabs) same[base(t.path)] = (same[base(t.path)] || 0) + 1;
  fill(list, tabs.map(t => h('div.tab', {
    class: (t === cur ? 'on ' : '') + (dirty(t) ? 'dirty' : ''), title: t.path, draggable: true, onmousedown: e => { if (e.button === 0) activate(t); if (e.button === 1) { e.preventDefault(); close(t); } },
    oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: 'Закрыть', icon: 'x', key: 'Ctrl+W', run: () => close(t) }, { label: 'Закрыть остальные', run: () => closeMany(tabs.filter(x => x !== t)) }, { label: 'Закрыть все', run: () => closeMany([...tabs]) }, '-', { label: 'Скопировать путь', icon: 'copy', run: () => navigator.clipboard.writeText(t.ro ? t.path : rel(t.path)) }, { label: 'Показать в файловом менеджере', icon: 'external', run: () => call('reveal', t.path) }]); },
    ondragstart: e => { e.dataTransfer.setData('tab', String(tabs.indexOf(t))); e.dataTransfer.effectAllowed = 'move'; }, ondragover: e => { if (e.dataTransfer.types.includes('tab')) e.preventDefault(); },
    ondrop: e => { const i = e.dataTransfer.getData('tab'); if (i === '') return; e.preventDefault(); const to = tabs.indexOf(t), [x] = tabs.splice(+i, 1); tabs.splice(to, 0, x); renderTabs(); session(); },
  }, fileIcon(t.path), h('span.nm', base(t.path), same[base(t.path)] > 1 && h('span.dim', ' ' + base(dir(t.path)))), h('button.ib', { title: 'Закрыть', onmousedown: e => e.stopPropagation(), onclick: e => { e.stopPropagation(); close(t); } }, icon('x')))));
  list.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  fire('dirty', tabs.filter(dirty).length);
}
export async function close(t = cur) {
  if (!t) return true;
  if (dirty(t)) {
    const a = await ask('Сохранить изменения?', `Файл «${base(t.path)}» изменён. Без сохранения правки пропадут.`, 'Сохранить', 'primary', [{ label: 'Не сохранять', value: 'no', cls: 'danger' }]);
    if (!a || a === true && !await save(t)) return false;
  }
  const i = tabs.indexOf(t); if (i < 0) return true;
  if (!t.ro) closed.push(t.path);
  tabs.splice(i, 1);
  if (cur === t) { cur = tabs[Math.min(i, tabs.length - 1)] || null; show(); } else renderTabs();
  t.model?.dispose(); session();
  return true;
}
async function closeMany(l) { for (const t of l) if (!await close(t)) return false; return true; }
export const closeAll = () => closeMany([...tabs]);
export const sessionNow = async () => { if (S.root) await call('session', snapshot()); };
/** Уйти из проекта: вкладки закрываются, но список запоминается. */
export async function closeAllKeep() {
  const keep = snapshot(), ds = tabs.filter(dirty);
  if (ds.length) { const a = await ask('Сохранить изменения?', ds.map(t => rel(t.path)).join('\n'), 'Сохранить', 'primary', [{ label: 'Не сохранять', value: 'no', cls: 'danger' }]); if (!a || a === true && !await saveAll()) return false; }
  await call('session', keep); session.cancel();
  for (const t of tabs) t.model?.dispose(); tabs = []; closed = []; cur = null; ed.setModel(null); show(); session.cancel();
  return true;
}
export const reopen = () => { const p = closed.pop(); if (p) open(p); };
export function nextTab(d) { if (tabs.length) activate(tabs[(tabs.indexOf(cur) + d + tabs.length) % tabs.length]); }

export async function save(t = cur, quiet, force) {
  if (!t?.model || t.ro || t.saving) return true;
  if (!dirty(t) && !force) return true;
  t.saving = true;
  try {
    if (!quiet && t === cur && S.set.formatOnSave && /\.lua$/.test(t.path)) await ed.getAction('editor.action.formatDocument')?.run();
    if (S.set.trim && !quiet) { const edits = []; for (let i = 1; i <= t.model.getLineCount(); i++) { const l = t.model.getLineContent(i), n = l.trimEnd().length; if (n < l.length) edits.push({ range: new monaco.Range(i, n + 1, i, l.length + 1), text: '' }); } if (edits.length && !/\.md$/.test(t.path)) t.model.pushEditOperations([], edits, () => null); }
    const v = t.model.getAlternativeVersionId(), r = await call('write', t.path, t.model.getValue(), force ? 0 : t.mtime);
    if (r.conflict) {
      if (quiet) { if (!t.warned) { t.warned = true; toast(`«${base(t.path)}» изменён другой программой, автосохранение для него остановлено`, 'warn', [['Разобраться', () => save(t)]]); } return false; }
      const a = await ask('Файл изменён снаружи', `Пока ты правил «${base(t.path)}», его изменила другая программа.\nЧью версию оставить?`, 'Записать мою', 'primary', [{ label: 'Взять с диска', value: 'disk' }]);
      if (a === 'disk') { await reload(t); return true; }
      t.saving = false;
      return a === true ? save(t, quiet, true) : false;
    }
    t.mtime = r.mtime; t.saved = v; t.warned = false; mark(t); fire('saved', t.path);
    return true;
  } catch (e) { toast('Не сохранилось: ' + e.message, 'error'); return false; } finally { t.saving = false; }
}
export async function saveAll(quiet) { let good = true; for (const t of [...tabs]) if (!await save(t, quiet)) good = false; return good; }
/** Текст открытого файла вместе с несохранёнными правками, иначе null. */
export const textOf = path => tabOf(path)?.model?.getValue() ?? null;
/** Записать новый текст в открытый файл: правку можно отменить через Ctrl+Z. */
export async function replaceText(path, text) {
  const t = tabOf(path), m = t.model, v = t === cur && ed.saveViewState();
  m.pushStackElement(); m.pushEditOperations([], [{ range: m.getFullModelRange(), text }], () => null); m.pushStackElement();
  if (v) ed.restoreViewState(v);
  return save(t, true);
}
async function reload(t) {
  const r = await call('read', t.path);
  if (r.text === undefined) return;
  if (r.text !== t.model.getValue()) { const v = t === cur && ed.saveViewState(); t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: r.text }], () => null); if (v) ed.restoreViewState(v); }
  t.mtime = r.mtime; t.saved = t.model.getAlternativeVersionId(); t.wasDirty = true; mark(t);
}
on('fs', async names => {
  const paths = names.map(abs);
  // тексты закрытых файлов, оставшиеся от переходов по коду, устарели
  for (const p of paths) { const m = monaco.editor.getModel(monaco.Uri.file(p)); if (m && !m.isAttachedToEditor() && !tabs.some(t => t.model === m)) m.dispose(); }
  filesChanged(paths);
  for (const t of [...tabs]) if (paths.includes(t.path) && !t.saving) {
    if (!await call('exists', t.path)) { if (t.model && !t.ro) t.mtime = 0; continue; }
    if (t.model) { if (!dirty(t)) await reload(t).catch(() => {}); } else if (t === cur) show();
  }
});
/** Файл или папку переименовали: вкладки следуют за ними. */
export async function moved(from, to) {
  for (const t of [...tabs]) if (t.path === from || t.path.startsWith(from + '/')) {
    const np = to + t.path.slice(from.length), was = cur, i = tabs.indexOf(t), text = dirty(t) ? t.model.getValue() : null;
    tabs.splice(i, 1); if (cur === t) { cur = null; ed.setModel(null); } t.model?.dispose();
    const n = await load(np); if (!n) continue;
    tabs.splice(tabs.indexOf(n), 1); tabs.splice(i, 0, n);
    if (text !== null) n.model.setValue(text);
    if (was === t) activate(n);
  }
  for (const b of S.bps) { const a = abs(b.f); if (a === from || a.startsWith(from + '/')) b.f = rel(to + a.slice(from.length)); }
  renderTabs(); fire('bps');
}
export function removed(path) { for (const t of [...tabs]) if (t.path === path || t.path.startsWith(path + '/')) { t.saved = t.model?.getAlternativeVersionId(); close(t); } }
on('will-edit', async paths => { for (const p of paths) if (!tabOf(p)) { const t = await load(p); if (t) renderTabs(); } });

const snapshot = () => ({ tabs: tabs.filter(t => !t.ro).map(t => ({ p: rel(t.path), l: t.pos?.lineNumber })), cur: cur && !cur.ro ? rel(cur.path) : null, bps: S.bps, watch: S.watch });
const session = debounce(() => { if (S.root) call('session', snapshot()); }, 400);
export const saveSession = session;
export async function restore(s) {
  for (const t of s?.tabs || []) if (await call('exists', abs(t.p))) await open(t.p, t.l, 1, false);
  if (s?.cur && tabOf(abs(s.cur))) activate(tabOf(abs(s.cur)));
}

/* ---- точки останова ---- */
export function toggleBp(path, line) {
  const f = rel(path), i = S.bps.findIndex(b => b.f === f && b.l === line);
  if (i >= 0) S.bps.splice(i, 1); else S.bps.push({ f, l: line });
  fire('bps');
}
function paintBps(t = cur) {
  if (!t?.model) return;
  const f = rel(t.path), mine = S.bps.filter(b => b.f === f);
  t.bp = t.model.deltaDecorations(t.bp || [], mine.map(b => ({ range: new monaco.Range(b.l, 1, b.l, 1), options: { glyphMarginClassName: b.off ? 'bp-hint' : 'bp-glyph' + (b.c ? ' bp-cond' : ''), glyphMarginHoverMessage: { value: b.c ? 'Останов, если `' + b.c + '`' : 'Точка останова. Щелчок убирает, правая кнопка — условие' }, stickiness: 1 } })));
  t.bpOf = mine;
  if (!t.bpWatch) { t.bpWatch = true; t.model.onDidChangeContent(debounce(() => {
    // точки едут вместе с кодом
    let ch = false; t.bp.forEach((d, i) => { const r = t.model.getDecorationRange(d), b = t.bpOf[i]; if (r && b && b.l !== r.startLineNumber) { b.l = r.startLineNumber; ch = true; } });
    if (ch) fire('bps');
  }, 300)); }
}
on('bps', () => { for (const t of tabs) paintBps(t); session(); });

let marks = {};
export function setMarks(m) { marks = m; paintMarks(); }
function paintMarks() {
  if (!deco) return;
  const out = [], f = cur && rel(cur.path);
  if (marks.now && marks.now.f === f) out.push({ range: new monaco.Range(marks.now.l, 1, marks.now.l, 1), options: { isWholeLine: true, className: 'line-now', glyphMarginClassName: 'now-glyph' } });
  if (marks.err && marks.err.f === f && cur.model && marks.err.l <= cur.model.getLineCount()) { const c = cur.model.getLineMaxColumn(marks.err.l); out.push({ range: new monaco.Range(marks.err.l, 1, marks.err.l, c), options: { isWholeLine: true, className: 'line-err', after: { content: '    ' + marks.err.msg.slice(0, 160), inlineClassName: 'err-inline' } } }); }
  deco.set(out);
}
function cursorInfo() {
  const l = ed?.getModel() && ed.getSelections(); if (!l) return;
  const p = ed.getPosition(), n = l.reduce((a, s) => a + ed.getModel().getValueLengthInRange(s), 0);
  fire('cursor', (l.length > 1 ? plural(l.length, 'курсор', 'курсора', 'курсоров') : `Строка ${p.lineNumber}, столбец ${p.column}`) + (n ? ` · выделено ${n}` : ''));
}
/** Правка текста: одно и то же в меню «Правка», в палитре команд и в списке клавиш. */
export const EDIT = [
  ['Найти в файле', 'Ctrl+F', 'actions.find', 'search'], ['Заменить в файле', 'Ctrl+H', 'editor.action.startFindReplaceAction', 'replace'], ['Заменить во всём проекте', 'Ctrl+Shift+H', () => fire('project-replace'), 'folder'], '-',
  ['Изменить все вхождения', 'Ctrl+Shift+L', 'editor.action.selectHighlights', 'edit'], ['Добавить следующее вхождение', 'Ctrl+D', 'editor.action.addSelectionToNextFindMatch', 'plus'], ['Пропустить вхождение и взять следующее', 'Ctrl+K Ctrl+D', 'editor.action.moveSelectionToNextFindMatch', 'go'], ['Переименовать во всём проекте', 'F2', 'editor.action.rename', 'wand'], '-',
  ['Ещё курсор строкой выше', 'Ctrl+Alt+↑', 'editor.action.insertCursorAbove'], ['Ещё курсор строкой ниже', 'Ctrl+Alt+↓', 'editor.action.insertCursorBelow'], ['Курсоры в концы выделенных строк', 'Shift+Alt+I', 'editor.action.insertCursorAtEndOfEachLineSelected'], ['Убрать последний курсор', 'Ctrl+U', 'cursorUndo', 'undo'], '-',
  ['Копия строки ниже', 'Shift+Alt+↓', 'editor.action.copyLinesDownAction', 'copy'], ['Удалить строку', 'Ctrl+Shift+K', 'editor.action.deleteLines', 'trash'], ['Закомментировать', 'Ctrl+/', 'editor.action.commentLine'], ['Сортировать строки', '', 'editor.action.sortLinesAscending'], ['В верхний регистр', '', 'editor.action.transformToUppercase', 'caseIcon'], ['В нижний регистр', '', 'editor.action.transformToLowercase', 'caseIcon'],
];
export const editRun = c => () => { if (typeof c === 'function') return c(); if (cur?.model) {
  // замена сразу берёт слово под курсором
  const w = c === 'editor.action.startFindReplaceAction' && !codeBox.querySelector('.find-widget.visible') && ed.getSelection().isEmpty() && cur.model.getWordAtPosition(ed.getPosition());
  if (w) { const l = ed.getPosition().lineNumber; ed.setSelection(new monaco.Range(l, w.startColumn, l, w.endColumn)); }
  act(c);
} else toast('Сначала открой текстовый файл'); };
function editMenu(el) { const r = el.getBoundingClientRect(); menu(r.right - 330, r.bottom + 4, EDIT.map(x => x === '-' ? x : { label: x[0], key: x[1] || undefined, icon: x[3], run: editRun(x[2]) })); }
function more(el) {
  const r = el.getBoundingClientRect(), s = S.set, tog = (k, label) => ({ label, on: s[k], run: () => { s[k] = !s[k]; applyOptions(); saveSettings(); } });
  menu(r.right - 240, r.bottom + 4, [{ label: 'Сохранить всё', icon: 'save', key: 'Ctrl+Shift+S', run: () => saveAll() }, { label: 'Найти и заменить', icon: 'replace', key: 'Ctrl+H', run: () => act('editor.action.startFindReplaceAction') }, { label: 'Список функций', icon: 'list', key: 'Ctrl+Shift+O', run: () => fire('palette', '@') }, '-', tog('wrap', 'Перенос строк'), tog('minimap', 'Миникарта'), tog('whitespace', 'Показывать пробелы'), tog('inlay', 'Подсказки параметров')]);
}
