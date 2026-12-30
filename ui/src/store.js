// Общее состояние и настройки.
export const DEFAULTS = {
  theme: 'night', zoom: 1, font: 'JetBrains Mono', fontSize: 14, lineHeight: 1.6, ligatures: true, tab: 2, spaces: true, wrap: false, minimap: true, whitespace: false, stickyScroll: true, brackets: true, smooth: true, cursor: 'line', lineNumbers: 'on', guides: true,
  autosave: 'off', formatOnSave: false, trim: true, lsp: true, diagnostics: true, inlay: false,
  middle: 'column', multiMod: 'alt', wheelZoom: true, autoClose: true, surround: true, dragText: true,
  luaVersion: 'LuaJIT', luaScope: 'OnChange', luaGlobals: '', luaLibs: '', luaPath: '?.lua; ?/init.lua', luaIgnore: '', luaCall: 'Replace', luaAutoRequire: true, luaTypes: false, luaQuote: 'none', luaLine: 120, luaInfer: false, luaRules: {},
  termSize: 13, shell: '', engineUpdate: 'ask', githubToken: '', hotReload: true, saveOnRun: true, clearOnRun: true, confirmQuit: true, mcp: false, mcpPort: 47120, mcpFollow: true,
  run: { mode: 'auto', renderer: 'auto', args: '', env: '', window: false, jit: true, onerror: true, keys: true, mute: false, fpscap: 0, speed: 1, os: '', touch: false, size: '', smooth: true, integer: false, gfxdebug: false },
};
/** Проверки lua-language-server: ключ настройки, название, пояснение, коды, важность по умолчанию. */
export const RULES = [
  ['undefined', 'Неизвестные глобальные переменные', 'Чаще всего это опечатка в имени', ['undefined-global'], 'Warning'],
  ['field', 'Неизвестные поля', 'Обращение к полю или функции, которых нет', ['undefined-field', 'inject-field'], 'Warning'],
  ['args', 'Число аргументов', 'Лишние или забытые аргументы и значения', ['redundant-parameter', 'missing-parameter', 'redundant-value', 'unbalanced-assignments', 'missing-return-value', 'redundant-return-value', 'missing-return', 'missing-fields'], 'Warning'],
  ['types', 'Несовпадение типов', 'Например, строка вместо числа', ['param-type-mismatch', 'assign-type-mismatch', 'cast-local-type', 'cast-type-mismatch', 'return-type-mismatch'], 'Warning'],
  ['nil', 'Возможный nil', 'Значение может быть nil, а проверки нет', ['need-check-nil'], 'Warning'],
  ['unused', 'Неиспользуемый код', 'Лишние переменные, функции и недостижимые строки', ['unused-local', 'unused-function', 'unused-label', 'unused-vararg', 'redundant-return', 'empty-block', 'code-after-break', 'unreachable-code'], 'Hint'],
  ['shadow', 'Повторное объявление local', 'Новая переменная прячет старую с тем же именем', ['redefined-local'], 'off'],
  ['global', 'Создание глобальных переменных', 'Подсказывает, где забыт local', ['lowercase-global'], 'off'],
  ['deprecated', 'Устаревшие функции', '', ['deprecated'], 'Warning'],
  ['double', 'Повторы в таблицах', 'Один и тот же ключ или метод задан дважды', ['duplicate-index'], 'Warning'],
  ['doubleset', 'Одна функция задана в разных местах', '', ['duplicate-set-field'], 'off'],
  ['spaces', 'Пробелы в конце строк', '', ['trailing-space'], 'off'],
];
export const rule = r => S.set.luaRules[r[0]] || r[4];
export const S = { set: null, root: null, name: '', config: null, boot: null, bps: [], libs: [] };
export function loadSettings(raw) { S.set = { ...DEFAULTS, ...raw, run: { ...DEFAULTS.run, ...raw?.run }, luaRules: { ...raw?.luaRules } }; }
let t;
export function saveSettings() { clearTimeout(t); t = setTimeout(() => window.ide.call('settings', S.set), 250); }
/** На Mac вместо Ctrl работает Command; F-клавиши, Tab и ` остаются на Control, как в VS Code. */
export const modKey = e => S.boot?.mac && !/^(F\d+|Tab|Backquote)$/.test(e.code) ? e.metaKey : e.ctrlKey;
/** Как показать сочетание клавиш: на Mac ⌘⇧⌥ вместо слов. */
export const kb = s => !S.boot?.mac || /F\d|Tab|`/.test(s) ? s : String(s).replaceAll('Ctrl+', '⌘').replaceAll('Shift+', '⇧').replaceAll('Alt+', '⌥');
export const rel = p => p.startsWith(S.root + '/') ? p.slice(S.root.length + 1) : p;
export const abs = p => /^([A-Za-z]:)?\//.test(p) ? p : `${S.root}/${p}`;
