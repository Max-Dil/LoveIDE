import 'monaco-editor/nls/lang/ru.js';
import * as monaco from 'monaco-editor';
export { monaco };
self.MonacoEnvironment = { getWorker: (_, label) => new Worker(label === 'json' ? 'json.worker.js' : 'editor.worker.js') };

const LUA = {
  defaultToken: '', tokenPostfix: '.lua',
  keywords: ['and', 'break', 'do', 'else', 'elseif', 'end', 'for', 'function', 'goto', 'if', 'in', 'local', 'not', 'or', 'repeat', 'return', 'then', 'until', 'while'],
  constants: ['true', 'false', 'nil'],
  builtins: ['assert', 'collectgarbage', 'dofile', 'error', 'getfenv', 'getmetatable', 'ipairs', 'load', 'loadfile', 'loadstring', 'next', 'pairs', 'pcall', 'print', 'rawequal', 'rawget', 'rawset', 'require', 'select', 'setfenv', 'setmetatable', 'tonumber', 'tostring', 'type', 'unpack', 'xpcall', 'string', 'table', 'math', 'io', 'os', 'debug', 'coroutine', 'bit', 'jit', 'ffi', 'utf8', '_G'],
  tokenizer: {
    root: [
      [/\b(love)(\.)(\w+)(\.)(\w+)/, ['love', 'delimiter', 'love.module', 'delimiter', 'love.func']],
      [/\b(love)(\.)(\w+)/, ['love', 'delimiter', 'love.func']],
      [/\blove\b/, 'love'],
      [/(\bfunction\b)(\s+)([\w.]+)(:)(\w+)/, ['keyword', '', 'type', 'delimiter', 'function']],
      [/(\bfunction\b)(\s+)([\w.]+)/, ['keyword', '', 'function']],
      [/([.:])(\w+)(?=\s*[({"'])/, ['delimiter', 'function']],
      [/(\.)([a-zA-Z_]\w*)/, ['delimiter', 'property']],
      [/\bself\b/, 'self'],
      [/[a-zA-Z_]\w*(?=\s*[({"'])/, { cases: { '@keywords': 'keyword', '@builtins': 'builtin', '@default': 'function' } }],
      [/[a-zA-Z_]\w*/, { cases: { '@keywords': 'keyword', '@constants': 'constant', '@builtins': 'builtin', '@default': 'identifier' } }],
      [/::\w+::/, 'keyword'],
      [/---.*$/, 'comment.doc'], [/--\[(=*)\[/, { token: 'comment', next: '@comment.$1' }], [/--.*$/, 'comment'],
      [/\[(=*)\[/, { token: 'string', next: '@lstring.$1' }],
      [/0[xX][\da-fA-F_]*(\.[\da-fA-F]*)?([pP][-+]?\d+)?/, 'number'], [/\d*\.?\d+([eE][-+]?\d+)?/, 'number'],
      [/"/, 'string', '@str."'], [/'/, 'string', "@str.'"],
      [/[{}()[\]]/, '@brackets'], [/\.\.\.?|[=<>~]=|[-+*/%^#=<>]/, 'operator'], [/[;,.:]/, 'delimiter'],
    ],
    comment: [[/\](=*)\]/, { cases: { '$1==$S2': { token: 'comment', next: '@pop' }, '@default': 'comment' } }], [/[^\]]+/, 'comment'], [/./, 'comment']],
    lstring: [[/\](=*)\]/, { cases: { '$1==$S2': { token: 'string', next: '@pop' }, '@default': 'string' } }], [/[^\]]+/, 'string'], [/./, 'string']],
    str: [[/[^\\"'%]+/, 'string'], [/\\(?:[abfnrtvz\\"']|x[\da-fA-F]{2}|\d{1,3}|u\{[\da-fA-F]+\}|$)/, 'string.escape'], [/%[-+ #0]*\d*\.?\d*[a-zA-Z%]/, 'string.escape'],
      [/["']/, { cases: { '$#==$S2': { token: 'string', next: '@pop' }, '@default': 'string' } }], [/./, 'string']],
  },
};
const GLSL = {
  tokenPostfix: '.glsl',
  keywords: 'if else for while do return break continue discard struct const uniform varying attribute extern in out inout layout flat smooth buffer shared readonly writeonly precision highp mediump lowp switch case default'.split(' '),
  types: 'void bool int uint float double number vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 sampler2D sampler3D samplerCube sampler2DArray sampler2DShadow Image ArrayImage CubeImage VolumeImage DepthImage image2D'.split(' '),
  love: 'effect position effects vertexmain pixelmain computemain love_ScreenSize love_PixelColor love_Canvases love_VertexID love_InstanceID VertexPosition VertexTexCoord VertexColor VaryingTexCoord VaryingColor MainTex TransformMatrix ProjectionMatrix TransformProjectionMatrix ViewSpaceFromLocal ClipSpaceFromView ClipSpaceFromLocal ViewNormalFromLocal Texel screen_coords'.split(' '),
  tokenizer: {
    root: [[/^\s*#.*$/, 'constant'], [/[a-zA-Z_]\w*/, { cases: { '@keywords': 'keyword', '@types': 'type', '@love': 'love.func', '@default': 'identifier' } }],
      [/\/\*/, 'comment', '@comment'], [/\/\/.*$/, 'comment'], [/\d*\.?\d+([eE][-+]?\d+)?[fu]?/, 'number'], [/[{}()[\]]/, '@brackets'], [/[-+*/%=<>!&|^~?:]+/, 'operator'], [/[;,.]/, 'delimiter']],
    comment: [[/\*\//, 'comment', '@pop'], [/./, 'comment']],
  },
};
monaco.languages.register({ id: 'love-lua', extensions: ['.lua', '.rockspec'], aliases: ['Lua'] });
monaco.languages.setMonarchTokensProvider('love-lua', LUA);
monaco.languages.setLanguageConfiguration('love-lua', {
  comments: { lineComment: '--', blockComment: ['--[[', ']]'] }, brackets: [['{', '}'], ['[', ']'], ['(', ')']],
  autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"', notIn: ['string'] }, { open: "'", close: "'", notIn: ['string', 'comment'] }],
  indentationRules: { increaseIndentPattern: /^((?!--).)*((\b(else|function|then|do|repeat)\b((?!\b(end|until)\b).)*)|(\{\s*))$/, decreaseIndentPattern: /^\s*((\b(elseif|else|end|until)\b)|(\})|(\)))/ },
  folding: { markers: { start: /^\s*--\s*#?region\b/, end: /^\s*--\s*#?endregion\b/ } },
  onEnterRules: [{ beforeText: /^\s*---.*$/, action: { indentAction: 0, appendText: '---' } }],
});
monaco.languages.register({ id: 'love-glsl', extensions: ['.glsl', '.frag', '.vert', '.vs', '.fs', '.comp'], aliases: ['GLSL'] });
monaco.languages.setMonarchTokensProvider('love-glsl', GLSL);
monaco.languages.setLanguageConfiguration('love-glsl', { comments: { lineComment: '//', blockComment: ['/*', '*/'] }, brackets: [['{', '}'], ['[', ']'], ['(', ')']], autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }] });

/* ---- темы ---- */
const pal = {
  night: { base: 'vs-dark', bg: '150f2b', pop: '221a42', fg: 'ece7ff', dim: '6f659b', key: 'ff6fb1', love: 'ff4d9d', mod: 'c9a2ff', fn: '5fcbff', str: '7fe6b5', num: 'ffb27a', con: 'ff8fc4', com: '776ca6', prop: 'c8c0ee', type: 'ffd98a', op: 'b7a8f0', sel: '7a4bd055', line: 'ffffff08' },
  candy: { base: 'vs-dark', bg: '2a1a40', pop: '41285e', fg: 'fdf0ff', dim: '9a7db8', key: 'ff8ac6', love: 'ff66b3', mod: 'd9b8ff', fn: '7ad7ff', str: 'a5f0c8', num: 'ffc494', con: 'ffa3d2', com: 'a183bf', prop: 'e4d2f8', type: 'ffe3a1', op: 'd2b9f5', sel: 'b060d055', line: 'ffffff0a' },
  day: { base: 'vs', bg: 'fffdff', pop: 'ffffff', fg: '2a1f4a', dim: 'a79cc6', key: 'c41c70', love: 'e0247d', mod: '7a45d8', fn: '0878b8', str: '14805a', num: 'b8500a', con: 'c41c70', com: '9388b3', prop: '4d3f78', type: '8f6200', op: '6a55b0', sel: 'c9b0ff66', line: '6c47e00a' },
};
for (const [n, p] of Object.entries(pal)) monaco.editor.defineTheme(n, {
  base: p.base, inherit: true,
  rules: [['', p.fg], ['keyword', p.key], ['love', p.love, 'bold'], ['love.module', p.mod], ['love.func', p.fn], ['function', p.fn], ['builtin', p.mod], ['constant', p.con], ['self', p.con, 'italic'], ['identifier', p.fg], ['property', p.prop], ['type', p.type], ['number', p.num], ['string', p.str], ['string.escape', p.num], ['comment', p.com, 'italic'], ['comment.doc', p.op, 'italic'], ['operator', p.op], ['delimiter', p.op], ['string.key.json', p.fn], ['string.value.json', p.str]]
    .map(([token, foreground, fontStyle]) => ({ token, foreground, fontStyle })),
  colors: {
    'editor.background': '#' + p.bg, 'editor.foreground': '#' + p.fg, 'editorLineNumber.foreground': '#' + p.dim, 'editorLineNumber.activeForeground': '#' + p.key, 'editorCursor.foreground': '#' + p.love, 'editor.selectionBackground': '#' + p.sel,
    'editor.lineHighlightBackground': '#' + p.line, 'editor.lineHighlightBorder': '#00000000', 'editorIndentGuide.background1': '#' + p.dim + '30', 'editorIndentGuide.activeBackground1': '#' + p.love + '90', 'editorWidget.background': '#' + p.pop, 'editorWidget.border': '#' + p.dim + '60', 'editorSuggestWidget.background': '#' + p.pop, 'editorSuggestWidget.selectedBackground': '#' + p.love + '38', 'editorSuggestWidget.highlightForeground': '#' + p.love,
    'editorHoverWidget.background': '#' + p.pop, 'editorStickyScroll.background': '#' + p.bg, 'editorGutter.background': '#' + p.bg, 'input.background': '#' + p.bg, 'focusBorder': '#' + p.fn, 'list.hoverBackground': '#' + p.love + '22', 'scrollbarSlider.background': '#' + p.mod + '40', 'scrollbarSlider.hoverBackground': '#' + p.mod + '70', 'minimap.background': '#' + p.bg, 'editorBracketMatch.border': '#' + p.love, 'editorBracketMatch.background': '#' + p.love + '30',
    'editorBracketHighlight.foreground1': '#' + p.op, 'editorBracketHighlight.foreground2': '#' + p.key, 'editorBracketHighlight.foreground3': '#' + p.fn, 'widget.shadow': '#00000060', 'menu.background': '#' + p.pop, 'menu.foreground': '#' + p.fg, 'menu.selectionBackground': '#' + p.love + '38', 'editorInlayHint.background': '#' + p.mod + '1c', 'editorInlayHint.foreground': '#' + p.dim,
  },
});

/* ---- цвета LÖVE: квадратик рядом с setColor(1, 0.3, 0.6), по щелчку палитра ---- */
const NUM = '\\s*(\\d*\\.?\\d+)\\s*';
const COLOR = new RegExp(`(?:setColor|setBackgroundColor|clear)\\s*\\((${NUM},${NUM},${NUM}(?:,${NUM})?)\\)|\\{(${NUM},${NUM},${NUM}(?:,${NUM})?)\\}`, 'g');
const f3 = n => String(+n.toFixed(3));
monaco.languages.registerColorProvider('love-lua', {
  provideDocumentColors(model) {
    const out = [], text = model.getValue();
    for (const m of text.matchAll(COLOR)) {
      const g = m[1] ? m.slice(2, 6) : m.slice(7, 11), body = m[1] || m[6], v = g.map(x => x === undefined ? undefined : +x);
      if (v.some(x => x > 1)) continue;
      const at = m.index + m[0].lastIndexOf(body), a = model.getPositionAt(at), b = model.getPositionAt(at + body.length);
      out.push({ color: { red: v[0], green: v[1], blue: v[2], alpha: v[3] ?? 1 }, range: monaco.Range.fromPositions(a, b) });
    }
    return out;
  },
  provideColorPresentations(model, { color: c, range }) {
    const four = model.getValueInRange(range).split(',').length === 4 || c.alpha < 1;
    return [{ label: [c.red, c.green, c.blue, ...(four ? [c.alpha] : [])].map(f3).join(', ') }];
  },
});

/* ---- заготовки ---- */
const SNIP = [
  ['love.load', 'function love.load()\n\t$0\nend', 'Один раз при запуске'], ['love.update', 'function love.update(dt)\n\t$0\nend', 'Каждый кадр, dt — секунды с прошлого кадра'], ['love.draw', 'function love.draw()\n\t$0\nend', 'Рисование кадра'],
  ['love.keypressed', 'function love.keypressed(key, scancode, isrepeat)\n\tif key == "${1:escape}" then\n\t\t$0\n\tend\nend', 'Нажата клавиша'], ['love.mousepressed', 'function love.mousepressed(x, y, button, istouch, presses)\n\t$0\nend', 'Щелчок мыши'], ['love.touchpressed', 'function love.touchpressed(id, x, y, dx, dy, pressure)\n\t$0\nend', 'Касание экрана'], ['love.resize', 'function love.resize(w, h)\n\t$0\nend', 'Изменён размер окна'],
  ['love.conf', 'function love.conf(t)\n\tt.identity = "${1:game}"\n\tt.window.title = "${2:Игра}"\n\tt.window.width = ${3:800}\n\tt.window.height = ${4:600}\n\tt.window.resizable = true\nend', 'Настройки в conf.lua'],
  ['class', 'local ${1:Name} = {}\n$1.__index = $1\n\nfunction $1.new(${2})\n\tlocal self = setmetatable({}, $1)\n\t$0\n\treturn self\nend\n\nreturn $1', 'Класс на метатаблицах'], ['forp', 'for ${1:k}, ${2:v} in pairs(${3:t}) do\n\t$0\nend', 'Цикл pairs'], ['fori', 'for ${1:i} = ${2:1}, ${3:10} do\n\t$0\nend', 'Цикл по числам'], ['forip', 'for ${1:i}, ${2:v} in ipairs(${3:t}) do\n\t$0\nend', 'Цикл ipairs'],
  ['shader', 'local ${1:shader} = love.graphics.newShader([[\n\tvec4 effect(vec4 color, Image tex, vec2 uv, vec2 screen)\n\t{\n\t\treturn Texel(tex, uv) * color;\n\t}\n]])', 'Шейдер'],
];
monaco.languages.registerCompletionItemProvider('love-lua', {
  provideCompletionItems(model, pos) {
    const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1), m = /(^|[^\w.:])([\w.]+)$/.exec(line);
    if (!m) return { suggestions: [] };
    const range = new monaco.Range(pos.lineNumber, pos.column - m[2].length, pos.lineNumber, pos.column);
    const start = /^\s*[\w.]*$/.test(line);
    return { suggestions: SNIP.filter(s => (start || !s[0].startsWith('love')) && s[0].startsWith(m[2].slice(0, 2))).map(([label, insertText, documentation]) => ({ label: { label, description: 'заготовка' }, kind: monaco.languages.CompletionItemKind.Snippet, insertText, documentation, insertTextRules: 4, range, filterText: label, sortText: '0' + label })) };
  },
});
export const langOf = p => /\.(lua|rockspec)$/i.test(p) ? 'love-lua' : /\.(glsl|frag|vert|vs|fs|comp)$/i.test(p) ? 'love-glsl' : undefined;
