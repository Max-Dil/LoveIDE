// Панель запущенной игры: окно игры, кнопки, графики, параметры.
import { call, on, fire, h, icon, btn, fill, toast, guard, covered, debounce, menu, size } from './util.js';
import { S, saveSettings } from './store.js';
import * as E from './editor.js';
import { D, bpList } from './debug.js';
import { clear, print } from './console.js';

export const G = { on: false, paused: false, full: false, max: false, brk: false };
let speedSel, sizeSel, el, nest, live, canvas, tiles, bar, optBox, times = [], shown = '', split, res, lastStat = 0, info, starting = false, modeSel;
const cmd = m => call('game', m), run = () => S.set.run;
/** На Mac игра всегда в своём окне: встроить чужое окно в Electron там нечем. */
const own = () => S.boot.mac || run().window;
export const SIZES = [['', 'Как в игре'], ['1920x1080', 'Full HD 1920×1080'], ['1280x720', 'HD 1280×720'], ['915x412', 'Телефон 20:9'], ['412x915', 'Телефон, вертикально'], ['1180x820', 'Планшет 1180×820'], ['1280x800', 'Steam Deck']];

export function buildGame(splitEl) {
  split = splitEl;
  live = h('span.live', ''); res = h('span.dim', { style: 'font-size:12px' }, ''); canvas = h('canvas'); tiles = h('div.tiles'); optBox = h('div.opts', { style: 'display:none' });
  info = h('div', 'Игра запускается…'); nest = h('div#nest', icon('heart', 'c-pink'), info);
  const speed = speedSel = h('select', { title: 'Скорость времени', onchange: () => { run().speed = +speed.value; saveSettings(); cmd({ c: 'speed', v: +speed.value }); } }, [.1, .25, .5, 1, 2, 4].map(v => h('option', { value: String(v), selected: v === run().speed }, v + '×')));
  const mode = modeSel = h('select', { title: 'Размер игры в панели', onchange: () => { run().mode = mode.value; saveSettings(); restart(); } }, [['auto', 'Авто'], ['scale', 'Вписать'], ['fill', 'Растянуть окно'], ['native', '1:1']].map(([v, t]) => h('option', { value: v, selected: v === run().mode }, t)));
  const sz = sizeSel = h('select', { title: 'Размер экрана игры', onchange: () => { run().size = sz.value; saveSettings(); restart(); } }, SIZES.map(([v, t]) => h('option', { value: v, selected: v === run().size }, t)));
  bar = {
    pause: btn('pause', 'Пауза (F6)', () => pause()), step: btn('stepFrame', 'Следующий кадр (F7)', frame), mute: btn(run().mute ? 'mute' : 'volume', 'Звук', () => { run().mute = !run().mute; saveSettings(); cmd({ c: 'mute', on: run().mute }); bar.mute.replaceChildren(icon(run().mute ? 'mute' : 'volume')); }),
  };
  el = h('div#game.card', { style: 'display:none' },
    h('div.bar', live, bar.pause, bar.step, btn('restart', 'Перезапустить (Ctrl+F5)', () => restart()), btn('stop', 'Остановить (Shift+F5)', stop), h('span.sep'), speed, sz, res, h('span.grow'), bar.mute, btn('camera', 'Снимок экрана игры', async () => cmd({ c: 'shot', path: await call('shotPath') })), btn('sliders', 'Параметры отладки', e => { const o = optBox.style.display === 'none'; optBox.style.display = o ? '' : 'none'; e.currentTarget.classList.toggle('on', o); }), btn('split', 'Скрыть или показать редактор', () => { G.max = !G.max; document.body.classList.toggle('gamemax', G.max); }), btn('full', 'Во весь экран (F11)', () => fullscreen(true))),
    nest, h('div.perf', canvas, tiles, optBox));
  options();
  new ResizeObserver(place).observe(nest);
  addEventListener('resize', place);
  // щелчок по самой IDE возвращает ей клавиатуру
  addEventListener('pointerdown', () => { if (G.on) call('focusGame', false); }, true);
  return el;
}
function opt(label, control, title) { return h('label.opt', { title }, h('span', label), control); }
function options() {
  const r = run(), sw = (k, live1) => h('input.sw', { type: 'checkbox', checked: r[k], onchange: e => { r[k] = e.target.checked; saveSettings(); live1 ? cmd(live1(r[k])) : note(); } });
  const sel = (k, list, live1) => h('select', { onchange: e => { r[k] = k === 'fpscap' ? +e.target.value : e.target.value; saveSettings(); live1 ? cmd(live1(r[k])) : note(); } }, list.map(([v, t]) => h('option', { value: String(v), selected: v === r[k] }, t)));
  const text = (k, ph) => h('input', { value: r[k], placeholder: ph, onchange: e => { r[k] = e.target.value; saveSettings(); note(); } });
  const note = () => toast('Подействует после перезапуска игры', 'info', G.on ? [['Перезапустить', () => restart()]] : []);
  let vs = true, wire = false;
  fill(optBox, opt('Как показать игру', modeSel, '«Авто»: окно с изменяемым размером заполняет панель, остальные вписываются целиком'),
    opt('Предел FPS', sel('fpscap', [[0, 'нет'], [15, '15'], [30, '30'], [60, '60'], [120, '120']], v => ({ c: 'fpscap', v }))), opt('Вертикальная синхронизация', h('input.sw', { type: 'checkbox', checked: vs, onchange: e => cmd({ c: 'vsync', on: vs = e.target.checked }) }), 'Выключи, чтобы увидеть настоящий запас скорости'),
    opt('Сетка полигонов', h('input.sw', { type: 'checkbox', checked: wire, onchange: e => cmd({ c: 'wire', on: wire = e.target.checked }) })), opt('Сглаживать при масштабе', sw('smooth', on1 => ({ c: 'smooth', on: on1 }))), opt('Целый масштаб (пиксель-арт)', sw('integer', on1 => ({ c: 'integer', on: on1 }))),
    opt('Мышь как касание', sw('touch', on1 => ({ c: 'touch', on: on1 })), 'Щелчки приходят в игру как касания пальцем'), opt('Останавливать на ошибке', sw('onerror'), 'Игра замирает на месте ошибки, и видны все переменные'), opt('Клавиши IDE во время игры', sw('keys'), 'F11, F6, F7, Ctrl+F5, Shift+F5 действуют, даже когда играешь'),
    opt('Система', sel('os', [['', 'настоящая'], ['Android', 'Android'], ['iOS', 'iOS'], [S.boot.win ? 'Linux' : 'Windows', S.boot.win ? 'Linux' : 'Windows'], ['OS X', 'macOS']]), 'Что вернёт love.system.getOS()'), opt('Видеодрайвер', sel('renderer', [['auto', 'авто'], ['vulkan', 'Vulkan'], ['opengl', 'OpenGL'], ['opengles', 'OpenGL ES']]), 'OpenGL ES работает как на телефонах'),
    opt('JIT-компилятор', sw('jit')), opt('Проверки графики', sw('gfxdebug'), 'Отладочный слой видеодрайвера'), !S.boot.mac && opt('В отдельном окне', sw('window')), opt('Аргументы', text('args', '--level 3')), opt('Переменные среды', text('env', 'ИМЯ=значение')),
    h('div.row', h('button.small', { onclick: () => cmd({ c: 'gc' }) }, 'Собрать мусор'), h('button.small', { onclick: () => { fire('show-panel', 'prof'); } }, 'Профайлер')));
}
/** Поменять параметры запуска из кода. true — подействует только после перезапуска игры. */
export function setRun(patch) {
  const live1 = { speed: v => ({ c: 'speed', v }), fpscap: v => ({ c: 'fpscap', v }), mute: v => ({ c: 'mute', on: v }), touch: v => ({ c: 'touch', on: v }), smooth: v => ({ c: 'smooth', on: v }), integer: v => ({ c: 'integer', on: v }) };
  let again = false;
  for (const k in patch) { if (run()[k] === patch[k]) continue; run()[k] = patch[k]; if (live1[k]) cmd(live1[k](patch[k])); else again = true; }
  saveSettings(); options(); speedSel.value = String(run().speed); sizeSel.value = run().size; modeSel.value = run().mode; bar.mute.replaceChildren(icon(run().mute ? 'mute' : 'volume'));
  return again && G.on;
}
let lastRect = '';
export function place() {
  if (!nest) return;
  const r = nest.getBoundingClientRect(), k = devicePixelRatio, vis = G.on && G.ready && !own() && r.width > 4 && !covered(r);
  const o = { x: Math.round(r.left * k), y: Math.round(r.top * k), w: Math.max(1, Math.round(r.width * k)), h: Math.max(1, Math.round(r.height * k)), visible: vis }, s = JSON.stringify(o);
  if (s !== lastRect) { lastRect = s; call('rect', o); }
  info.textContent = own() && G.on ? 'Игра открыта в отдельном окне' : G.ready ? 'Игра на время скрыта под окном IDE' : 'Игра запускается…';
}
on('overlay', () => place());

/** Запустить игру; ошибки летят наружу. start() показывает их пользователю. */
export async function launch() {
  if (starting) return;
  if (!S.root) return toast('Сначала открой проект');
  starting = true;
  try {
    if (S.set.saveOnRun && !await E.saveAll(true)) return;
    if (S.set.clearOnRun) clear();
    G.on = true; G.ready = false; G.paused = false; G.brk = false; times = []; shown = ''; lastStat = Date.now();
    D.paused = false;
    el.style.display = ''; split.style.display = ''; ui();
    await new Promise(ok => { requestAnimationFrame(ok); setTimeout(ok, 300); }); lastRect = ''; place();
    const r = run(), m = /^(\d+)x(\d+)$/.exec(r.size);
    const a = await call('run', { args: r.args, env: r.env, window: own(), renderer: r.renderer, gfxdebug: r.gfxdebug, bridge: { mode: r.mode, jit: r.jit, onerror: r.onerror, keys: r.keys, mute: r.mute, fpscap: r.fpscap, speed: r.speed, os: r.os || undefined, touch: r.touch, smooth: r.smooth, integer: r.integer, vw: m ? +m[1] : undefined, vh: m ? +m[2] : undefined, bps: bpList() } });
    print(`▶ LÖVE ${a.sha.slice(0, 8)}${own() ? ', отдельное окно' : ''}`, 'sys');
  } catch (e) { G.on = false; done(); if (e.message === 'NO_ENGINE') fire('need-engine'); else throw e; } finally { starting = false; }
}
export const start = guard(launch);
export const stop = () => call('stop');
export const restart = async () => { if (G.on) await call('stop'); await start(); };
export const pause = (v = !G.paused) => { if (G.on && !D.brk) cmd({ c: 'pause', on: v }); };
export const frame = () => { if (!G.on || D.brk) return; if (!G.paused) pause(true); else cmd({ c: 'step', n: 1 }); };
export function fullscreen(v = !G.full) {
  if (!G.on && v) return;
  if (v === G.full) return;
  G.full = v; document.body.classList.toggle('gamefull', v); call('win', v ? 'full' : 'unfull');
  if (v) { cmd({ c: 'hint', text: 'F11 или Shift+Esc — вернуться в LoveIDE' }); call('focusGame', true); }
  setTimeout(place, 60); setTimeout(place, 350);
}
on('win', w => { if (!w.full && G.full) { G.full = false; document.body.classList.remove('gamefull'); } setTimeout(place, 60); });
function done() { if (G.full) fullscreen(false); G.on = G.ready = false; G.max = false; document.body.classList.remove('gamemax'); el.style.display = 'none'; split.style.display = 'none'; place(); ui(); }
function ui() {
  const st = D.brk ? 'stop' : G.paused ? 'pause' : '';
  live.className = 'live ' + st; live.textContent = D.brk ? 'стоп' : G.paused ? 'пауза' : 'идёт';
  bar.pause.replaceChildren(icon(G.paused ? 'play' : 'pause')); bar.pause.title = (G.paused ? 'Продолжить' : 'Пауза') + ' (F6)'; bar.pause.classList.toggle('on', G.paused);
  fire('game-ui');
}
on('game', m => {
  if (m.e === 'window') { G.ready = true; place(); }
  if (m.e === 'mode') { G.ready ||= own(); res.textContent = `${m.w}×${m.h}`; }
  if (m.e === 'paused') { G.paused = m.on; lastStat = Date.now(); ui(); }
  if (m.e === 'break' || m.e === 'resumed') { G.brk = m.e === 'break'; lastStat = Date.now(); setTimeout(ui); if (G.brk && G.full) fullscreen(false); }
  if (m.e === 'fullscreen') fullscreen(m.on);
  if (m.e === 'key') ({ fullscreen: () => fullscreen(), leave: () => { fullscreen(false); call('focusGame', false); E.editor().focus(); }, restart, stop, pause: () => pause(), frame })[m.action]?.();
  if (m.e === 'shot') toast('Снимок сохранён', 'ok', [['Показать', () => call('reveal', m.path)]]);
  if (m.e === 'exit') done();
  if (m.e === 'reload') { if (m.ok) toast(`${m.path} обновлён в игре`, 'love'); else if (m.restart) toast(`${m.path}: ${m.why}`, 'info', [['Перезапустить', () => restart()]]); else toast(`${m.path}: ${m.why}`, 'error'); }
  if (m.e === 'stats') stats(m);
});
const reload = debounce((l) => { const s = new Set(l); reloads.length = 0; for (const p of s) if (G.on && S.set.hotReload) cmd({ c: 'reload', path: p }); }, 150), reloads = [];
on('fs', names => { if (!G.on || !S.set.hotReload) return; for (const n of names) if (/\.(lua|png|jpe?g|bmp|tga)$/i.test(n) && !n.startsWith('builds/')) reloads.push(n); if (reloads.length) reload(reloads); });

const PERIOD = 240;
function stats(m) {
  lastStat = Date.now();
  if (m.w) res.textContent = `${m.w}×${m.h}`;
  times.push(...m.ft); if (times.length > PERIOD) times = times.slice(-PERIOD);
  graph(m);
  const s = [...times].sort((a, b) => a - b), low = s.length ? 1000 / s[Math.floor(s.length * .99)] : 0;
  const rows = [['FPS', Math.round(m.fps)], ['1% худших', low ? Math.round(low) : '—'], ['update', m.upd.toFixed(2) + ' мс'], ['draw', m.drw.toFixed(2) + ' мс'], ['draw-вызовы', m.draws ?? '—'], ['склеено', m.batched ?? '—'], ['холстов', m.canvases ?? '—'], ['шейдеров', m.shaders ?? '—'], ['память Lua', size(m.mem * 1024)], ['видеопамять', size(m.vram || 0)], ['мышь', `${Math.round(m.mx)}, ${Math.round(m.my)}`], ['кадр', m.frame]];
  if (tiles.children.length !== rows.length) fill(tiles, rows.map(([k]) => h('div.tile', h('b'), h('span', k))));
  rows.forEach(([, v], i) => { const b = tiles.children[i].firstChild; if (b.textContent !== String(v)) b.textContent = v; });
  if (G.paused !== m.paused && !D.brk) { G.paused = m.paused; ui(); }
}
function graph() {
  const k = devicePixelRatio, w = canvas.clientWidth * k, hh = canvas.clientHeight * k; if (!w) return;
  if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
  const c = canvas.getContext('2d'), cs = getComputedStyle(document.documentElement), col = n => cs.getPropertyValue(n).trim(), top = Math.max(20, Math.min(100, Math.max(...times, 1) * 1.15)), step = w / PERIOD;
  c.clearRect(0, 0, w, hh); c.font = `${10 * k}px Inter`;
  for (const [ms, t] of [[16.67, '60 FPS'], [33.3, '30 FPS']]) if (ms < top) { const y = hh - hh * ms / top; c.strokeStyle = col('--line'); c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); c.fillStyle = col('--faint'); c.fillText(t, 6 * k, y - 3 * k); }
  const g = c.createLinearGradient(0, hh, 0, 0); g.addColorStop(0, '#2bb8ff'); g.addColorStop(.55, '#9a6bff'); g.addColorStop(1, '#ff4d8d'); c.fillStyle = g;
  times.forEach((t, i) => { const b = Math.max(1, hh * Math.min(t, top) / top); c.fillRect((PERIOD - times.length + i) * step, hh - b, Math.max(1, step - .6 * k), b); });
}
setInterval(() => { if (document.hidden) lastStat = Date.now(); if (G.on && G.ready && !G.paused && !D.brk && Date.now() - lastStat > 4000 && live.className !== 'live stop') { live.className = 'live stop'; live.textContent = 'не отвечает'; toast('Игра не рисует кадры уже 4 секунды. Возможно, в коде бесконечный цикл.', 'warn', [['Остановить', stop]]); } }, 1000);
