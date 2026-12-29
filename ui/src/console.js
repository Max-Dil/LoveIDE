// Консоль игры: вывод, ошибки и строка для команд Lua.
import { call, on, fire, h, icon, btn, fill, debounce } from './util.js';
import { S, abs } from './store.js';
import { open } from './editor.js';
import { D, req } from './debug.js';

let log, input, last = null, stick = true, hist = [], hi = 0, queue = [];
const LINK = /([\w./\-а-яёА-ЯЁ ]*[\w\-а-яёА-ЯЁ]+\.lua):(\d+)/g;
function linked(text) {
  const out = []; let at = 0;
  for (const m of text.matchAll(LINK)) { const f = m[1].trimStart(), i = m.index + m[1].length - f.length; out.push(text.slice(at, i), h('a', { onclick: () => call('exists', abs(f)).then(ok => ok && open(abs(f), +m[2])) }, `${f}:${m[2]}`)); at = m.index + m[0].length; }
  out.push(text.slice(at)); return out;
}
export function print(text, cls = '', f, l) {
  const key = cls + text + f + l;
  const lastQ = queue.at(-1) || last;
  if (lastQ && lastQ.key === key) { lastQ.n++; if (lastQ.el) { if (!lastQ.cnt) lastQ.el.append(lastQ.cnt = h('span.cnt')); lastQ.cnt.textContent = '×' + lastQ.n; } return; }
  queue.push({ key, n: 1, text, cls, f, l });
  if (queue.length === 1) requestAnimationFrame(flush);
}
function flush() {
  const f = document.createDocumentFragment();
  if (queue.length > 3000) queue = queue.slice(-3000);
  for (const q of queue) { q.el = h('div.l', { class: q.cls }, h('span.tx', linked(q.text)), q.f && h('span.at', { onclick: () => open(abs(q.f), q.l) }, `${q.f}:${q.l}`)); if (q.n > 1) q.el.append(q.cnt = h('span.cnt', '×' + q.n)); f.append(q.el); last = q; }
  queue = []; log.append(f);
  while (log.childElementCount > 4000) log.firstChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}
export function clear() { queue = []; last = null; fill(log); }
export function buildConsole() {
  log = h('div.log', { onscroll: () => { stick = log.scrollTop + log.clientHeight > log.scrollHeight - 24; } });
  input = h('input', { placeholder: 'Команда Lua в запущенной игре, например player.x = 100', spellcheck: false, onkeydown: async e => {
    if (e.key === 'ArrowUp' && hi > 0) { input.value = hist[--hi]; e.preventDefault(); } else if (e.key === 'ArrowDown') { input.value = hist[++hi] ?? ''; hi = Math.min(hi, hist.length); } else if (e.key === 'Enter' && input.value.trim()) {
      const code = input.value.trim(); if (hist.at(-1) !== code) hist.push(code); hi = hist.length; input.value = ''; stick = true;
      print('› ' + code, 'in'); last = null;
      if (!D.run) return print('Игра не запущена', 'warn');
      const r = await req({ c: 'eval', code, frame: D.brk ? D.frame : undefined });
      if (!r.ok) print(String(r.r).replace(/^\[string "консоль"\]:\d+: |^консоль:\d+: /, ''), 'err'); else if (r.r.length) print(r.r.map(v => v.v).join('   '), 'res');
    }
  } });
  return h('div', { style: 'display:flex;flex-direction:column' }, (log.style.flex = 1, log), h('div.repl', icon('chevron'), input));
}
on('game', m => {
  if (m.e === 'log') print(m.text, { error: 'err', print: '' }[m.level] || '', m.f, m.l);
  if (m.e === 'out') for (const l of m.text.split('\n')) print(l, m.level === 'err' ? 'err' : 'dim');
  if (m.e === 'break' && m.reason === 'error' || m.e === 'error') { last = null; print(m.msg + (m.trace ? '\n' + m.trace.trim().split('\n').filter(l => !/bridge\.lua|\[love "|\[C\]: in function 'xpcall'/.test(l)).join('\n') : ''), 'err'); fire('show-panel', 'console'); }
  if (m.e === 'reload') { if (m.ok) print(`↻ ${m.path} заменён на ходу`, 'sys'); else print(`↻ ${m.path}: ${m.why}`, m.restart ? 'warn' : 'err'); }
  if (m.e === 'exit') { last = null; print(m.err ? 'Игра не запустилась: ' + m.err : m.stopped || m.code === 0 ? `Игра закрыта, работала ${(m.ms / 1000).toFixed(1)} с` : `Игра завершилась аварийно (${m.signal ? 'сигнал ' + m.signal : 'код ' + (m.code > 0xffff ? '0x' + m.code.toString(16).toUpperCase() : m.code)})`, m.stopped || m.code === 0 ? 'sys' : 'err'); if (!m.stopped && m.code !== 0) fire('show-panel', 'console'); }
});
