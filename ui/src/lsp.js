// Клиент lua-language-server для редактора.
import { monaco } from './monaco.js';
import { call, on, fire, toast, h, debounce } from './util.js';
import { S, RULES, rule, abs, saveSettings } from './store.js';
import { ru } from './luaru.js';

const L = monaco.languages;
let id = 0, ready = false, waiting = new Map(), docs = new Map();
export const problems = new Map();                       // путь -> список маркеров, в том числе у закрытых файлов
export const lspState = { text: '', busy: false, version: '' };
const uri = p => monaco.Uri.file(p).toString(), 
  // в Windows у адреса файла путь вида /c:/Игры, а у нас везде C:/Игры
  filePath = u => u.path.replace(/^\/([A-Za-z]):/, (_, d) => d.toUpperCase() + ':'), pathOf = u => filePath(monaco.Uri.parse(u));
const send = m => call('lsp', { jsonrpc: '2.0', ...m });
const request = (method, params) => new Promise((ok, bad) => { const n = ++id; waiting.set(n, [ok, bad]); send({ id: n, method, params }); setTimeout(() => { if (waiting.delete(n)) ok(null); }, 15000); });
const notify = (method, params) => send({ method, params });
const range = r => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
const pos = p => ({ line: p.lineNumber - 1, character: p.column - 1 });
const state = patch => { Object.assign(lspState, patch); fire('lsp-state'); };

const words = (s, by = /[,;\n]+/) => (s || '').split(by).map(x => x.trim()).filter(Boolean);
const folder = p => abs((S.boot.win ? p.replaceAll('\\', '/') : p).replace(/^~(?=\/|$)/, S.boot.home)).replace(/\/$/, '');
function luaSettings() {
  const s = S.set, off = [...(s.luaRules.other || [])], severity = {};
  for (const r of RULES) { const v = rule(r); for (const c of r[3]) if (v === 'off') off.push(c); else severity[c] = v; }
  return {
    runtime: { version: s.luaVersion, path: words(s.luaPath).length ? words(s.luaPath) : ['?.lua', '?/init.lua'], pathStrict: false }, workspace: { library: [...S.libs, ...words(s.luaLibs).map(folder)], checkThirdParty: false, ignoreDir: ['builds', '.git', '.vscode', ...words(s.luaIgnore)], maxPreload: 5000 },
    diagnostics: { globals: ['love', ...words(s.luaGlobals, /[\s,;]+/)], enable: s.diagnostics, disable: off, severity, neededFileStatus: {}, workspaceEvent: s.luaScope, workspaceDelay: 800 },
    completion: { callSnippet: s.luaCall, keywordSnippet: 'Replace', showWord: 'Fallback', autoRequire: s.luaAutoRequire }, type: { inferParamType: s.luaInfer }, hint: { enable: s.inlay || s.luaTypes, paramName: s.inlay ? 'All' : 'Disable', paramType: s.luaTypes, setType: s.luaTypes, arrayIndex: 'Disable', semicolon: 'Disable' }, telemetry: { enable: false }, hover: { previewFields: 20 },
    format: { enable: true, defaultConfig: { indent_style: S.set.spaces ? 'space' : 'tab', indent_size: String(S.set.tab), quote_style: s.luaQuote, max_line_length: String(s.luaLine) } }, window: { progressBar: true, statusBar: false },
  };
}
export async function startLsp(install) {
  ready = false; docs.clear(); waiting.clear(); problems.clear();
  if (!S.root || !S.set.lsp) return state({ text: 'Подсказки выключены', busy: false });
  state({ text: 'Подсказки запускаются…', busy: true });
  let r;
  try { r = await call('lspStart', !!install); } catch (e) { state({ text: 'Подсказки не работают', busy: false }); return toast(e.message, 'error'); }
  if (r.missing) {
    state({ text: 'Подсказки не установлены', busy: false });
    return toast('Умные подсказки и поиск ошибок работают через lua-language-server. Установить? Нужно около 5 МБ.', 'info', [['Установить', () => startLsp(true)]]);
  }
  S.libs = r.libs; lspState.version = r.version || '';
  await request('initialize', {
    processId: null, rootUri: uri(S.root), workspaceFolders: [{ uri: uri(S.root), name: S.name }], initializationOptions: { changeConfiguration: false },
    capabilities: {
      workspace: { configuration: true, workspaceFolders: true, didChangeWatchedFiles: { dynamicRegistration: true } }, window: { workDoneProgress: true },
      textDocument: { synchronization: {}, completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown'], resolveSupport: { properties: ['documentation', 'detail'] }, labelDetailsSupport: true }, contextSupport: true }, hover: { contentFormat: ['markdown'] },
        signatureHelp: { signatureInformation: { documentationFormat: ['markdown'], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true } }, definition: {}, references: {}, rename: { prepareSupport: true }, documentSymbol: { hierarchicalDocumentSymbolSupport: true }, formatting: {}, publishDiagnostics: { relatedInformation: false }, inlayHint: {}, codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix'] } } } },
    },
  });
  notify('initialized', {});
  ready = true;
  for (const m of monaco.editor.getModels()) track(m);
  state({ text: r.version ? `LÖVE ${r.version}` : 'Подсказки готовы', busy: false });
}
on('lsp', m => {
  if (m.exit) { if (ready) { ready = false; state({ text: 'Подсказки остановились', busy: false }); } return; }
  if (m.id !== undefined && m.method) {
    let result = null;
    if (m.method === 'workspace/configuration') { const s = luaSettings(); result = m.params.items.map(i => i.section === 'Lua' ? s : i.section === 'files.exclude' ? {} : i.section === 'files.associations' ? {} : null); }
    if (m.method === 'workspace/applyEdit') { putEdits(applyEdit(m.params.edit)); result = { applied: true }; }
    // выбор имени для require: движок ищет модули от корня игры, поэтому верно самое полное имя
    if (m.method === 'window/showMessageRequest') result = (m.params.actions || []).filter(a => /^[^\s]+$/.test(a.title)).sort((a, b) => b.title.length - a.title.length)[0] || null;
    return send({ id: m.id, result });
  }
  if (m.id !== undefined) { const w = waiting.get(m.id); waiting.delete(m.id); return m.error ? w?.[0](null) : w?.[0](m.result); }
  if (m.method === 'textDocument/publishDiagnostics') {
    const p = pathOf(m.params.uri);
    if (!p.startsWith(S.root + '/')) return;
    const list = m.params.diagnostics.map(d => ({ ...range(d.range), startLineNumber: d.range.start.line + 1, startColumn: d.range.start.character + 1, endLineNumber: d.range.end.line + 1, endColumn: d.range.end.character + 1, message: ru(d.message), raw: d, severity: { 1: 8, 2: 4, 3: 2, 4: 1 }[d.severity] || 2, code: d.code && String(d.code), source: 'Lua', tags: d.tags }));
    if (list.length) problems.set(p, list); else problems.delete(p);
    const model = monaco.editor.getModel(monaco.Uri.file(p));
    if (model) monaco.editor.setModelMarkers(model, 'lua', list);
    fire('problems', p);
  }
  if (m.method === '$/progress') { const v = m.params.value; if (v.kind === 'end') state({ busy: false }); else state({ busy: true }); }
});
/** Правки, которые прислал сервер. Закрытые файлы откроются вкладками, чтобы их было видно и можно было отменить. */
async function putEdits(edits) {
  const by = new Map(); for (const e of edits) { const p = filePath(e.resource); by.set(p, [...(by.get(p) || []), e.textEdit]); }
  for (const [p, l] of by) { let m = monaco.editor.getModel(monaco.Uri.file(p)); if (!m) { await ensureModels([{ uri: uri(p), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }]); fire('will-edit', [p]); m = monaco.editor.getModel(monaco.Uri.file(p)); } if (m) { m.pushStackElement(); m.pushEditOperations([], l, () => null); m.pushStackElement(); } }
}
/** Команды из подсказок и исправлений. Настройки меняем у себя, остальное делает сервер. */
async function runCommand(c) {
  if (c.command !== 'lua.setConfig') { for (const m of monaco.editor.getModels()) if (docs.has(m.uri.toString())) flush(m); return request('workspace/executeCommand', { command: c.command, arguments: c.arguments }); }
  const s = S.set, before = JSON.stringify({ luaRules: s.luaRules, luaGlobals: s.luaGlobals, luaVersion: s.luaVersion, luaLibs: s.luaLibs }); let text = '';
  for (const { key, value } of c.arguments) {
    if (key === 'Lua.diagnostics.disable') { const r = RULES.find(r => r[3].includes(value)); if (r) s.luaRules = { ...s.luaRules, [r[0]]: 'off' }; else s.luaRules = { ...s.luaRules, other: [...new Set([...(s.luaRules.other || []), value])] }; text = `Проверка «${r ? r[1] : value}» выключена`; }
    if (key === 'Lua.diagnostics.globals') { s.luaGlobals = [...new Set([...words(s.luaGlobals, /[\s,;]+/), value])].join(', '); text = `«${value}» теперь известная переменная`; }
    if (key === 'Lua.runtime.version') { s.luaVersion = value; text = `Код проверяется как ${value}. Игра всё равно работает на LuaJIT`; }
    if (key === 'Lua.workspace.library') { s.luaLibs = [...new Set([...words(s.luaLibs), value])].join(', '); text = 'Библиотека подключена'; }
  }
  if (!text) return;
  const go = () => { saveSettings(); fire('lua-cfg'); };
  go(); toast(text, 'ok', [['Вернуть', () => { Object.assign(s, JSON.parse(before)); go(); }]]);
}
monaco.editor.registerCommand('ide.lsp', (_, c) => runCommand(c));
export const reconfigure = () => { if (ready) notify('workspace/didChangeConfiguration', { settings: { Lua: luaSettings() } }); };
export const filesChanged = list => { if (ready) notify('workspace/didChangeWatchedFiles', { changes: list.filter(p => p.endsWith('.lua')).map(p => ({ uri: uri(p), type: 2 })) }); };

/** Спросить сервер о любом файле проекта, даже если он не открыт во вкладке. */
export async function query(method, path, params = {}) {
  if (!ready) throw new Error(lspState.text === 'Подсказки не установлены' ? 'lua-language-server не установлен: вызови code_server с action=install' : `Проверка кода не работает (${lspState.text})`);
  const u = uri(path), had = docs.has(u);
  if (had) flush(monaco.editor.getModel(monaco.Uri.file(path)));
  else { const r = await call('read', path); if (r.text === undefined) throw new Error('Это не текстовый файл'); notify('textDocument/didOpen', { textDocument: { uri: u, languageId: 'lua', version: 1, text: r.text } }); }
  try { return await request(method, { textDocument: { uri: u }, ...params }); } finally { if (!had && !docs.has(u)) notify('textDocument/didClose', { textDocument: { uri: u } }); }
}
/** Правки сервера по файлам: путь -> список правок. */
export const editsByFile = e => { const by = new Map(); for (const x of applyEdit(e)) { const p = filePath(x.resource); by.set(p, [...(by.get(p) || []), x.textEdit]); } return by; };
export const pathOfUri = pathOf;

function flush(model) {
  const d = docs.get(model.uri.toString());
  if (d && d.v !== model.getVersionId()) { d.v = model.getVersionId(); notify('textDocument/didChange', { textDocument: { uri: model.uri.toString(), version: d.v }, contentChanges: [{ text: model.getValue() }] }); }
}
export function track(model) {
  const u = model.uri.toString();
  if (!ready || model.getLanguageId() !== 'love-lua' || docs.has(u)) return;
  const d = { v: model.getVersionId() };
  docs.set(u, d);
  notify('textDocument/didOpen', { textDocument: { uri: u, languageId: 'lua', version: d.v, text: model.getValue() } });
  const later = debounce(() => flush(model), 220);
  model.onDidChangeContent(later);
  model.onWillDispose(() => { later.cancel(); docs.delete(u); notify('textDocument/didClose', { textDocument: { uri: u } }); });
}
const at = (model, p) => { flush(model); return { textDocument: { uri: model.uri.toString() }, position: pos(p) }; };
const md = v => !v ? undefined : typeof v === 'string' ? { value: v } : Array.isArray(v) ? { value: v.map(x => x.value ?? x).join('\n\n') } : { value: v.value };
const ok = m => ready && docs.has(m.uri.toString());
async function ensureModels(locs) {
  for (const l of locs) { const u = monaco.Uri.parse(l.uri); if (!monaco.editor.getModel(u)) try { const r = await call('read', filePath(u)); if (r.text !== undefined) monaco.editor.createModel(r.text, u.path.endsWith('.lua') ? 'love-lua' : undefined, u); } catch { /* файла нет */ } }
  return locs.map(l => ({ uri: monaco.Uri.parse(l.uri), range: range(l.range) }));
}
function applyEdit(e) {
  const all = Object.entries(e.changes || {}).concat((e.documentChanges || []).filter(d => d.edits).map(d => [d.textDocument.uri, d.edits]));
  return all.flatMap(([u, edits]) => edits.map(x => ({ resource: monaco.Uri.parse(u), versionId: undefined, textEdit: { range: range(x.range), text: x.newText } })));
}
const KIND = { 1: 18, 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 7, 9: 8, 10: 9, 11: 12, 12: 13, 13: 15, 14: 17, 15: 27, 16: 19, 17: 20, 18: 21, 19: 23, 20: 16, 21: 14, 22: 6, 23: 10, 24: 11, 25: 24 };
L.registerCompletionItemProvider('love-lua', {
  triggerCharacters: ['.', ':', '"', "'", '@', '/', '('],
  async provideCompletionItems(model, p, ctx) {
    if (!ok(model)) return;
    const r = await request('textDocument/completion', { ...at(model, p), context: { triggerKind: ctx.triggerKind + 1, triggerCharacter: ctx.triggerCharacter } });
    if (!r) return;
    const w = model.getWordUntilPosition(p), def = new monaco.Range(p.lineNumber, w.startColumn, p.lineNumber, w.endColumn);
    return { incomplete: r.isIncomplete, suggestions: (r.items || r).filter(i => i.kind !== 1 || i.label !== w.word).map(i => ({ label: i.labelDetails ? { label: i.label, detail: i.labelDetails.detail, description: i.labelDetails.description } : i.label, kind: KIND[i.kind] ?? 18, detail: i.detail, documentation: md(i.documentation), sortText: '1' + (i.sortText || i.label), filterText: i.filterText, insertText: i.textEdit?.newText ?? i.insertText ?? i.label, insertTextRules: i.insertTextFormat === 2 ? 4 : 0, range: i.textEdit?.range ? range(i.textEdit.range) : def, additionalTextEdits: i.additionalTextEdits?.map(e => ({ range: range(e.range), text: e.newText })), command: i.command && { id: 'ide.lsp', title: i.command.title || '', arguments: [i.command] }, src: i })) };
  },
  async resolveCompletionItem(i) { if (!i.src?.data) return i; const r = await request('completionItem/resolve', i.src); return r ? { ...i, documentation: md(r.documentation), detail: r.detail || i.detail } : i; },
});
L.registerHoverProvider('love-lua', { async provideHover(m, p) { if (!ok(m)) return; const r = await request('textDocument/hover', at(m, p)); return r?.contents ? { contents: [md(r.contents)], range: r.range && range(r.range) } : null; } });
L.registerSignatureHelpProvider('love-lua', { signatureHelpTriggerCharacters: ['(', ','], async provideSignatureHelp(m, p) { if (!ok(m)) return; const r = await request('textDocument/signatureHelp', at(m, p)); if (!r?.signatures?.length) return null; return { value: { activeSignature: r.activeSignature || 0, activeParameter: r.activeParameter ?? r.signatures[r.activeSignature || 0]?.activeParameter ?? 0, signatures: r.signatures.map(s => ({ label: s.label, documentation: md(s.documentation), activeParameter: s.activeParameter, parameters: (s.parameters || []).map(x => ({ label: x.label, documentation: md(x.documentation) })) })) }, dispose() {} }; } });
L.registerDefinitionProvider('love-lua', { async provideDefinition(m, p) { if (!ok(m)) return; const r = await request('textDocument/definition', at(m, p)); return r ? ensureModels([r].flat().map(l => l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange } : l)) : null; } });
L.registerReferenceProvider('love-lua', { async provideReferences(m, p) { if (!ok(m)) return; const r = await request('textDocument/references', { ...at(m, p), context: { includeDeclaration: true } }); return r ? ensureModels(r) : null; } });
L.registerRenameProvider('love-lua', {
  async provideRenameEdits(m, p, newName) { const r = await request('textDocument/rename', { ...at(m, p), newName }); if (!r) return { edits: [], rejectReason: 'Здесь нечего переименовать' }; const edits = applyEdit(r); await ensureModels(edits.map(e => ({ uri: e.resource.toString(), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }))); fire('will-edit', edits.map(e => filePath(e.resource))); return { edits }; },
});
const sym = s => ({ name: s.name, detail: s.detail || '', kind: s.kind - 1, tags: [], range: range(s.range), selectionRange: range(s.selectionRange), children: (s.children || []).map(sym) });
export const symbols = async m => { if (!ok(m)) return []; flush(m); return (await request('textDocument/documentSymbol', { textDocument: { uri: m.uri.toString() } }) || []).filter(s => s.range).map(sym); };
L.registerDocumentSymbolProvider('love-lua', { provideDocumentSymbols: symbols });
L.registerDocumentFormattingEditProvider('love-lua', { async provideDocumentFormattingEdits(m, o) { if (!ok(m)) return; flush(m); const r = await request('textDocument/formatting', { textDocument: { uri: m.uri.toString() }, options: { tabSize: o.tabSize, insertSpaces: o.insertSpaces } }); return (r || []).map(e => ({ range: range(e.range), text: e.newText })); } });
L.registerInlayHintsProvider('love-lua', { async provideInlayHints(m, r) { if (!ok(m) || !(S.set.inlay || S.set.luaTypes)) return { hints: [], dispose() {} }; flush(m); const l = await request('textDocument/inlayHint', { textDocument: { uri: m.uri.toString() }, range: { start: { line: r.startLineNumber - 1, character: 0 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } } }); return { hints: (l || []).map(x => ({ label: typeof x.label === 'string' ? x.label : x.label.map(y => y.value).join(''), position: { lineNumber: x.position.line + 1, column: x.position.character + 1 }, kind: x.kind, paddingLeft: x.paddingLeft, paddingRight: x.paddingRight })), dispose() {} }; } });
L.registerCodeActionProvider('love-lua', {
  async provideCodeActions(m, r, ctx) {
    const list = (problems.get(filePath(m.uri)) || []).filter(x => x.raw && ctx.markers.some(k => k.startLineNumber === x.startLineNumber && k.startColumn === x.startColumn && k.message === x.message));
    if (!ok(m) || !list.length) return { actions: [], dispose() {} };
    flush(m);
    const a = await request('textDocument/codeAction', { textDocument: { uri: m.uri.toString() }, range: { start: pos(r.getStartPosition()), end: pos(r.getEndPosition()) }, context: { diagnostics: list.map(x => x.raw) } });
    return { actions: (a || []).map(x => ({ title: ru(x.title), kind: x.kind || 'quickfix', diagnostics: ctx.markers, edit: x.edit && { edits: applyEdit(x.edit) }, command: x.command && { id: 'ide.lsp', title: ru(x.title), arguments: [x.command] } })), dispose() {} };
  },
}, { providedCodeActionKinds: ['quickfix'] });
