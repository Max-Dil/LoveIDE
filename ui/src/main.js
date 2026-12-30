import { call, on, fire, h, icon, btn, fill, toast, guard, menu, under, splitter, ask, base, plural } from './util.js';
import { S, loadSettings, saveSettings, rel, abs, modKey, kb } from './store.js';
import { monaco } from './monaco.js';
import * as E from './editor.js';
import * as Tree from './tree.js';
import * as Term from './term.js';
import * as Dbg from './debug.js';
import * as Con from './console.js';
import * as Game from './game.js';
import * as Side from './side.js';
import { openSettings, applyTheme, setting } from './settings.js';
import * as Agent from './agent.js';
import { startLsp, problems, lspState } from './lsp.js';
import { palette } from './palette.js';
import { showWelcome, hideWelcome, newProject } from './welcome.js';

const app = document.querySelector('#app');
let side, bottom, views = {}, rail = {}, panels = {}, ptabs = {}, view = 'files', panel = 'term', play, st = {}, layout, shell, projBtn, gameEl, omni;

async function boot() {
  S.boot = await call('boot'); loadSettings(S.boot.settings); S.watch = []; layout = { side: 262, bottom: 230, game: .5, ...S.set.layout }; applyTheme();
  const v = (id, el) => (views[id] = el);
  const railBtn = (id, ic, t) => (rail[id] = btn(ic, t, () => view === id && !side.hidden ? hideSide(true) : showSide(id)));
  play = h('button#play.primary', { onclick: () => Game.G.on ? Dbg.D.brk ? Dbg.step('continue') : Game.stop() : Game.start() });
  projBtn = h('button#proj', { onclick: e => projectMenu(e.currentTarget) }, icon('folder'), h('span', ''), icon('down'));
  omni = h('button#omni', { onclick: () => pal('') }, icon('search'), h('span', 'Найти файл или команду'), h('kbd', kb('Ctrl+P')));
  const top = h('div#top', { ondblclick: e => { if (e.target.id === 'top') call('win', 'max'); } }, h('img.logo', { src: 'logo.png', alt: '' }), h('span.brand', 'LoveIDE'), projBtn, omni, h('button', { title: 'Собрать игру под другие системы (Ctrl+Shift+B)', onclick: () => showSide('build'), class: 'row' }, icon('package'), 'Собрать'), play,
    h('div.wc', btn('min', 'Свернуть', () => call('win', 'min')), btn('winMax', 'Развернуть', () => call('win', 'max')), btn('x', 'Закрыть', () => call('win', 'close'))));
  side = h('div#side.card', { style: `width:${layout.side}px` }, v('files', Tree.buildTree()), v('search', Side.buildSearch()), v('debug', Dbg.buildDebug()), v('build', Side.buildBuild()), v('engine', Side.buildEngine()));
  const sSplit = splitter(true, () => side.offsetWidth, w => { side.style.width = (layout.side = Math.max(190, Math.min(innerWidth * .5, w))) + 'px'; }, saveLayout);
  const edit = E.buildEditor();
  // граница слева от игры: тянем влево — игра растёт
  const gSplit = splitter(true, () => -gameEl.offsetWidth, w => { layout.game = Math.max(.2, Math.min(.8, -w / gameEl.parentElement.offsetWidth)); sizeGame(); }, saveLayout); gSplit.style.display = 'none';
  gameEl = Game.buildGame(gSplit); const sizeGame = () => { gameEl.style.flex = `0 0 ${layout.game * 100}%`; }; sizeGame();
  const pt = (id, ic, t, el) => { panels[id] = el; ptabs[id] = h('button.pt', { onclick: () => showPanel(id) }, icon(ic), t); return ptabs[id]; };
  const probs = h('div.scroll', { style: 'padding:0 8px 8px' });
  const tabsBar = h('div.ptabs', pt('term', 'terminal', 'Терминал', Term.buildTerm()), pt('console', 'log', 'Консоль игры', Con.buildConsole()), pt('problems', 'alert', 'Проблемы', probs), pt('prof', 'flame', 'Профайлер', Dbg.buildProfiler()), pt('agent', 'bot', 'Агент', Agent.buildAgent()), h('span.grow'), btn('plus', 'Новый терминал', () => { showPanel('term', false); Term.newTerm(); }), btn('clear', 'Очистить консоль', Con.clear), btn('x', 'Скрыть панель', () => hideBottom(true)));
  bottom = h('div#bottom.card', { style: `height:${layout.bottom}px` }, tabsBar, h('div.pbody', Object.values(panels)));
  const bSplit = splitter(false, () => -bottom.offsetHeight, y => { bottom.style.height = (layout.bottom = Math.max(110, Math.min(innerHeight * .75, -y))) + 'px'; }, saveLayout); shell = { sSplit, bSplit };
  st = { git: h('button', { onclick: () => showPanel('term') }), prob: h('button', { title: 'Проблемы в коде', onclick: () => showPanel('problems') }), prog: h('span'), lsp: h('button', { title: 'Языковой сервер: щелчок перезапускает', onclick: () => startLsp() }), lua: h('button', { title: 'Версия Lua для проверки кода. Щелчок открывает настройки', onclick: () => openSettings('lua') }), pos: h('button', { title: 'Перейти к строке', onclick: () => pal(':') }), mcp: h('button', { onclick: () => openSettings('mcp') }), eng: h('button', { title: 'Движок LÖVE', onclick: () => showSide('engine') }) };
  add(app, top, h('div#mid', h('div#rail', railBtn('files', 'folder', 'Файлы (Ctrl+Shift+E)'), railBtn('search', 'search', 'Поиск (Ctrl+Shift+F)'), railBtn('debug', 'bug', 'Отладка (Ctrl+Shift+D)'), railBtn('build', 'package', 'Сборка (Ctrl+Shift+B)'), railBtn('engine', 'heart', 'Движок LÖVE'), h('span.grow'), btn('panel', 'Нижняя панель (Ctrl+`)', () => hideBottom(!bottom.hidden)), btn('settings', 'Настройки (Ctrl+,)', () => openSettings())), side, sSplit, h('div#main', h('div#center', edit, gSplit, gameEl), bSplit, bottom)), h('div#status', st.git, st.prob, st.prog, h('span.grow'), st.lua, st.pos, st.lsp, st.mcp, st.eng));
  showSide('files'); showPanel('term', false); hideBottom(!!layout.noBottom); paintPlay(); paintProblems(probs); on('problems', () => paintProblems(probs)); paintLsp(); paintEngine(); paintMcp(); Agent.setupAgent({ openProject: openRaw, showSide, showPanel, setting });
  const p = S.boot.open || S.boot.last;
  if (p) await openProject(p); else showWelcome(openProject);
  const e = await call('engines');
  if (!e.installed.some(x => x.host)) Side.firstEngine(() => startLsp()); else { Side.paintEngines(); setTimeout(() => Side.checkUpdates(), 2500); }
}
const add = (el, ...k) => el.append(...k);
function saveLayout() { S.set.layout = layout; saveSettings(); Game.place(); }
function showSide(id) { view = id; hideSide(false); for (const k in views) { views[k].style.display = k === id ? '' : 'none'; rail[k].classList.toggle('on', k === id); } if (id === 'search') Side.focusSearch(); if (id === 'debug') Dbg.refreshVars(); if (id === 'engine') Side.paintEngines(); }
function hideSide(v) { side.hidden = v; side.style.display = shell.sSplit.style.display = v ? 'none' : ''; if (v) rail[view].classList.remove('on'); else rail[view].classList.add('on'); }
function showPanel(id, focus = true) { if (Game.G.full) return; panel = id; hideBottom(false); for (const k in panels) { panels[k].style.display = k === id ? '' : 'none'; if (k === id && k !== 'term') panels[k].style.display = k === 'problems' ? 'block' : 'flex'; ptabs[k].classList.toggle('on', k === id); } if (id === 'term' && S.root && focus) Term.ensureTerm(); }
function hideBottom(v) { bottom.hidden = v; bottom.style.display = shell.bSplit.style.display = v ? 'none' : ''; layout.noBottom = v; document.body.classList.toggle('nobottom', v); saveLayout(); }
on('show-side', showSide); on('show-panel', id => showPanel(id, false)); on('palette', p => pal(p)); on('run', () => Game.start()); on('stop', () => Game.stop()); on('restart', () => Game.restart()); on('need-engine', () => Side.firstEngine(() => Game.start())); on('term-here', d => { showPanel('term', false); Term.newTerm(d); });
on('engine', () => { paintEngine(); startLsp(); }); on('open-project', p => openProject(p));

async function openRaw(dir) {
  if (S.root && !await leave()) return;
  const r = await call('openProject', dir);
  S.root = r.root; S.name = r.name; S.config = r.config; S.bps = r.session?.bps || []; S.watch = r.session?.watch || [];
  hideWelcome(); projBtn.querySelector('span').textContent = r.name; document.title = r.name + ' — LoveIDE';
  await Tree.openRoot(); Side.paintConfig(); Side.paintEngines(); paintEngine(); Con.clear();
  await E.restore(r.session);
  if (!r.session && r.hasMain) await E.open('main.lua');
  fire('bps'); startLsp(); if (!bottom.hidden && panel === 'term') Term.ensureTerm();
}
const openProject = guard(openRaw);
async function leave() { if (!await E.closeAllKeep()) return false; if (Game.G.on) await call('stop'); Term.resetTerms(); return true; }
async function closeProject() { if (S.root && !await leave()) return; S.root = null; await call('closeProject'); S.boot.recent = (await call('boot')).recent; projBtn.querySelector('span').textContent = ''; showWelcome(openProject); }
function projectMenu(el) {
  menu(...under(el), [{ label: 'Новая игра…', icon: 'plus', run: () => newProject(openProject) }, { label: 'Открыть папку…', icon: 'folderOpen', key: 'Ctrl+O', run: openFolder }, '-', ...S.boot.recent.filter(r => r.path !== S.root).slice(0, 6).map(r => ({ label: r.name, icon: 'heart', run: () => openProject(r.path) })), '-', { label: 'Настройки игры и сборка', icon: 'package', run: () => showSide('build') }, { label: 'Показать в файловом менеджере', icon: 'external', run: () => call('openPath', S.root) }, { label: 'Закрыть проект', icon: 'home', run: closeProject }]);
}
const openFolder = guard(async () => { const d = await call('pickFolder', 'Папка с игрой'); if (d) openProject(d); });

function paintPlay() { const on1 = Game.G.on, b = Dbg.D.brk; play.classList.toggle('run', on1 && !b); fill(play, icon(on1 && !b ? 'stop' : 'play'), b ? 'Дальше' : on1 ? 'Стоп' : 'Играть'); play.title = b ? 'Продолжить (F5)' : on1 ? 'Остановить (Shift+F5)' : 'Запустить игру (F5)'; }
on('game-ui', paintPlay);
function paintProblems(box) {
  let e = 0, w = 0; const out = [];
  for (const [p, l] of [...problems].sort()) { const s = [...l].filter(m => m.severity >= 4).sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber); if (!s.length) continue; out.push(h('div.node', icon('file', 'c-blue'), h('span.nm', rel(p)), h('span.dim', s.length))); for (const m of s.slice(0, 60)) { m.severity === 8 ? e++ : w++; out.push(h('div.frame', { onclick: () => E.open(p, m.startLineNumber, m.startColumn) }, icon('alert', m.severity === 8 ? 'c-red' : 'c-yellow'), h('span', { title: m.message }, m.message.split('\n')[0]), h('span.at', m.startLineNumber + ':' + m.startColumn))); } }
  fill(box, out.length ? out : h('div.empty', 'Проблем не найдено.')); fill(st.prob, icon('alert', e ? 'c-red' : w ? 'c-yellow' : ''), String(e + w));
  ptabs.problems.querySelector('.n')?.remove(); if (e + w) ptabs.problems.append(h('span.n', { class: e ? '' : 'w' }, String(e + w)));
}
on('lua-cfg', () => startLsp());
function paintLsp() { st.lua.textContent = S.set.luaVersion; st.lua.style.display = S.set.lsp ? '' : 'none'; fill(st.lsp, icon(lspState.busy ? 'refresh' : 'zap', lspState.busy ? 'c-yellow' : 'c-green'), lspState.busy && lspState.version ? 'Читаю проект…' : lspState.text); st.lsp.style.display = lspState.text ? '' : 'none'; }
on('lsp-state', paintLsp);
function paintMcp() {
  const m = Agent.mcp, show = S.set.mcp; ptabs.agent.style.display = show ? '' : 'none'; st.mcp.style.display = show ? '' : 'none'; if (!show && panel === 'agent') { panel = 'term'; if (!bottom.hidden) showPanel('term', false); }
  fill(st.mcp, icon('bot', m.error ? 'c-red' : m.client ? 'c-green' : ''), m.client ? m.client.name : 'MCP'); st.mcp.title = m.error || (m.client ? `ИИ-агент ${m.client.name} подключён к IDE` : 'ИИ-агенты могут подключиться к IDE');
}
on('mcp-ui', paintMcp);
async function paintEngine() { const e = await call('engines'), h1 = e.installed.filter(x => x.host), pin = S.config?.engine, x = pin && pin !== 'latest' ? h1.find(y => y.sha === pin) : h1[0]; fill(st.eng, icon('heart', 'c-pink'), x ? 'LÖVE ' + x.sha.slice(0, 8) : 'Движок не установлен'); }
on('progress-ui', l => fill(st.prog, l.length ? `⬇ ${l[0].label} ${l[0].total ? Math.round(100 * l[0].got / l[0].total) + '%' : ''}` : ''));
on('git', g => { fill(st.git, icon('branch'), g ? g.branch : ''); st.git.style.display = g ? '' : 'none'; }); on('cursor', t => { if (st.pos) st.pos.textContent = t; }); on('project-replace', () => { showSide('search'); Side.focusReplace(); }); on('tab', t => { if (st.pos) st.pos.style.display = t?.model ? '' : 'none'; });
on('win', w => { document.querySelector('.wc').children[1].replaceChildren(icon(w.max ? 'winRestore' : 'winMax')); });
on('close-request', async () => { if (E.anyDirty().length) { const l = E.anyDirty(), a = await ask('Сохранить перед выходом?', `${plural(l.length, 'файл изменён', 'файла изменены', 'файлов изменены')}: ${l.map(t => base(t.path)).join(', ')}`, 'Сохранить и выйти', 'primary', [{ label: 'Выйти без сохранения', value: 'no', cls: 'danger' }]); if (!a) return; if (a === true && !await E.saveAll()) return; } await E.sessionNow(); call('quit'); });

const commands = () => [
  { label: 'Запустить игру', key: 'F5', icon: 'play', run: () => Game.start() }, { label: 'Остановить игру', key: 'Shift+F5', icon: 'stop', run: () => Game.stop() }, { label: 'Перезапустить игру', key: 'Ctrl+F5', icon: 'restart', run: () => Game.restart() }, { label: 'Игра во весь экран', key: 'F11', icon: 'full', run: () => Game.fullscreen() }, { label: 'Собрать игру', key: 'Ctrl+Shift+B', icon: 'package', run: () => showSide('build') },
  { label: 'Новый файл', icon: 'filePlus', run: () => { showSide('files'); Tree.newFile(); } }, { label: 'Новая игра', icon: 'plus', run: () => newProject(openProject) }, { label: 'Открыть папку', key: 'Ctrl+O', icon: 'folderOpen', run: openFolder }, { label: 'Закрыть проект', icon: 'home', run: closeProject }, { label: 'Сохранить всё', key: 'Ctrl+Shift+S', icon: 'save', run: () => E.saveAll() },
  { label: 'Привести код в порядок', key: 'Shift+Alt+F', icon: 'wand', run: () => E.act('editor.action.formatDocument') }, ...E.EDIT.filter(x => x !== '-').map(x => ({ label: x[0], key: x[1], icon: x[3], run: E.editRun(x[2]) })), { label: 'Настройки проверки Lua', icon: 'moon', run: () => openSettings('lua') }, { label: 'Искать по проекту', key: 'Ctrl+Shift+F', icon: 'search', run: () => showSide('search') }, { label: 'Свернуть все функции', icon: 'collapse', run: () => E.act('editor.foldAll') }, { label: 'Развернуть все функции', icon: 'list', run: () => E.act('editor.unfoldAll') },
  { label: 'Новый терминал', icon: 'terminal', run: () => { showPanel('term', false); Term.newTerm(); } }, { label: 'Профайлер', icon: 'flame', run: () => showPanel('prof') }, { label: 'Проверить новые сборки LÖVE', icon: 'heart', run: async () => { showSide('engine'); await Side.checkUpdates(false); } }, { label: 'Настройки ИИ-агентов (MCP)', icon: 'bot', run: () => openSettings('mcp') }, { label: 'Перезапустить подсказки', icon: 'zap', run: () => startLsp() }, { label: 'Документация LÖVE', icon: 'external', run: () => call('external', 'https://love2d.org/wiki/Main_Page') }, { label: 'Настройки', key: 'Ctrl+,', icon: 'settings', run: () => openSettings() }, { label: 'Сочетания клавиш', icon: 'keyboard', run: () => openSettings('keys') },
];
const pal = p => S.root ? palette(p, commands) : palette('>', commands);
const zoom = d => { const l = [.8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2], i = l.indexOf(S.set.zoom); S.set.zoom = d ? l[Math.max(0, Math.min(l.length - 1, i + d))] : 1; applyTheme(); saveSettings(); setTimeout(Game.place, 200); };

const KEY = {
  F5: () => Dbg.D.brk ? Dbg.step('continue') : Game.G.on ? toast('Игра уже идёт. Ctrl+F5 перезапустит её') : Game.start(), 'S+F5': () => Game.stop(), 'C+F5': () => Game.restart(), F6: () => Game.pause(), F7: () => Game.frame(), F11: () => Game.fullscreen(), F10: () => Dbg.step('next'), F8: () => Dbg.step('step'), 'S+F8': () => Dbg.step('out'),
  F9: () => { const t = E.current(); if (t?.model) E.toggleBp(t.path, E.editor().getPosition().lineNumber); }, 'C+KeyP': () => pal(''), 'CS+KeyP': () => pal('>'), 'CS+KeyO': () => pal('@'), 'C+KeyG': () => pal(':'), 'CS+KeyF': () => showSide('search'), 'CS+KeyH': () => fire('project-replace'), 'C+KeyF': () => E.editRun('actions.find')(), 'C+KeyH': () => E.editRun('editor.action.startFindReplaceAction')(), 'CS+KeyE': () => showSide('files'), 'CS+KeyD': () => showSide('debug'), 'CS+KeyB': () => showSide('build'), 'C+KeyB': () => hideSide(!side.hidden),
  'C+Backquote': () => bottom.hidden || panel !== 'term' ? showPanel('term') : hideBottom(true), 'C+KeyS': () => E.save(), 'CS+KeyS': () => E.saveAll(), 'C+KeyW': () => E.close(), 'CS+KeyT': () => E.reopen(), 'C+Tab': () => E.nextTab(1), 'CS+Tab': () => E.nextTab(-1), 'C+Comma': () => openSettings(), 'C+KeyO': () => openFolder(), 'C+Equal': () => zoom(1), 'C+Minus': () => zoom(-1), 'C+Digit0': () => zoom(0), 'C+KeyN': () => { showSide('files'); Tree.newFile(); },
};
addEventListener('keydown', e => {
  const m = (modKey(e) ? 'C' : '') + (e.shiftKey ? 'S' : ''), f = !e.altKey && KEY[(m ? m + '+' : '') + e.code];
  if (!f || document.querySelector('.mwrap')) return;
  // в терминале Ctrl+буква принадлежит программам терминала
  if (e.target.closest?.('.xterm') && e.ctrlKey && !S.boot.mac && !e.shiftKey && /^Key/.test(e.code)) return;
  if (!S.root && !['C+Comma', 'C+KeyO', 'CS+KeyP', 'C+Equal', 'C+Minus', 'C+Digit0'].includes(m + '+' + e.code)) return;
  e.preventDefault(); e.stopPropagation(); f();
}, true);
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); });

// значение переменной под мышью, когда игра стоит на точке останова
monaco.languages.registerHoverProvider('love-lua', { async provideHover(model, p) {
  if (!Dbg.D.brk) return null; const w = model.getWordAtPosition(p); if (!w) return null;
  const head = /[\w.\]\[]*$/.exec(model.getLineContent(p.lineNumber).slice(0, w.startColumn - 1))[0], v = await Dbg.hoverValue(head + w.word);
  return v === null ? null : { contents: [{ value: '**Сейчас:** `' + v.replaceAll('`', "'") + '`' }] };
} });
window.__t = { S, Agent, E, Game, Dbg, showSide, showPanel, openProject, openSettings, pal, problems, lspState };
boot().catch(e => { console.error(e); toast(e.message, 'error'); });
