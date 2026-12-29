// Поиск файлов и команд.
import { call, h, icon, fill, overlay, fileIcon, base, dir } from './util.js';
import { S, abs } from './store.js';
import * as E from './editor.js';
import { symbols } from './lsp.js';

let close = null;
function score(q, s) {
  const l = s.toLowerCase(); let i = 0, sc = 0, prev = -2; const at = [];
  const w = l.lastIndexOf('/') + 1, sub = l.indexOf(q, w);
  if (sub >= 0) return { sc: 1000 - (sub - w) * 4 - s.length * .2, at: [...q].map((_, k) => sub + k) };
  for (const c of q) { i = l.indexOf(c, i); if (i < 0) return null; sc += i === prev + 1 ? 9 : i === 0 || /[\/_. -]/.test(l[i - 1]) ? 7 : 1; at.push(i); prev = i++; }
  return { sc: sc - s.length * .05, at };
}
const paint = (s, at) => { const set = new Set(at); return [...s].map((c, i) => set.has(i) ? h('u', c) : c); };
export async function palette(prefix, commands) {
  close?.();
  const back = document.activeElement, res = h('div.res'), i = h('input', { value: prefix, placeholder: 'Файл. Символ > покажет команды, @ функции, : строку' }), el = h('div.pal', i, res);
  document.body.append(el); const free = overlay(el), out = e => { if (!el.contains(e.target)) close(); };
  close = () => { el.remove(); free(); removeEventListener('mousedown', out, true); close = null; if (document.activeElement === document.body) back?.focus?.(); };
  addEventListener('mousedown', out, true); i.focus();
  let items = [], sel = 0, files = null, syms = null, my = 0;
  const flat = l => l.flatMap(s => [s, ...flat(s.children)]);
  const go = async () => {
    const n = ++my, v = i.value; let list;
    if (v[0] === '>') list = commands().map(c => ({ t: c.label, k: c.key, ic: icon(c.icon || 'command', 'c-pink'), run: c.run }));
    else if (v[0] === '@') { const m = E.current()?.model; syms ||= m ? flat(await symbols(m)) : []; list = syms.map(s => ({ t: s.name, p: s.detail, ic: icon('code', 'c-blue'), run: () => E.open(E.current().path, s.selectionRange.startLineNumber) })); }
    else if (v[0] === ':') { const l = parseInt(v.slice(1)); list = l && E.current()?.model ? [{ t: `Перейти к строке ${l}`, ic: icon('chevron'), all: 1, run: () => E.open(E.current().path, l) }] : []; }
    else { files ||= S.root ? await call('walk') : []; list = files.map(f => ({ t: f, file: 1, ic: fileIcon(f), run: () => E.open(abs(f)) })); }
    if (n !== my) return;
    const q = v.replace(/^[>@:]/, '').trim().toLowerCase().replace(/\s+/g, v[0] === '>' ? ' ' : '');
    items = q && v[0] !== ':' ? list.map(x => ({ ...x, m: score(q, x.t) })).filter(x => x.m).sort((a, b) => b.m.sc - a.m.sc).slice(0, 60) : list.slice(0, 200);
    sel = 0; draw();
  };
  const draw = () => {
    fill(res, items.length ? items.map((x, k) => { const b = x.file ? base(x.t) : x.t, o = x.t.length - b.length; return h('div.it', { class: k === sel ? 'on' : '', onclick: () => pick(k), onmousemove: () => { if (sel !== k) { res.children[sel]?.classList.remove('on'); sel = k; res.children[k].classList.add('on'); } } }, x.ic, h('b', paint(b, (x.m?.at || []).map(a => a - o))), x.file ? h('span.p', dir('/' + x.t).slice(1)) : x.k ? h('kbd', { style: 'margin-left:auto' }, x.k) : h('span.p', x.p || '')); }) : h('div.empty', 'Ничего не нашлось'));
    res.children[sel]?.scrollIntoView({ block: 'nearest' });
  };
  const pick = k => { const x = items[k]; if (x) { close(); x.run(); } };
  i.oninput = go; i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter') pick(sel); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; draw(); } } };
  go();
}
