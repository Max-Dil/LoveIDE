// Дерево файлов проекта.
import { call, on, fire, h, icon, btn, fill, base, dir, toast, guard, ask, menu, fileIcon, debounce, plural } from './util.js';
import { S, rel, abs, modKey } from './store.js';
import * as E from './editor.js';
import { problems } from './lsp.js';

let el, box, open = new Set(), cache = new Map(), sel = new Set(), last = null, clip = null, git = null, editing = null, filter = '', all = [];
const sorted = () => [...box.querySelectorAll('.node[data-p]')];

export function buildTree() {
  const f = h('input', { placeholder: 'Фильтр по имени', oninput: debounce(async () => { filter = f.value.trim().toLowerCase(); if (filter) all = await call('walk'); render(); }, 120), onkeydown: e => { if (e.key === 'Escape') { f.value = ''; filter = ''; render(); } } });
  box = h('div.tree.scroll', { tabIndex: 0, onkeydown: keys, oncontextmenu: e => { if (e.target === box) { e.preventDefault(); sel.clear(); ctx(e, S.root, true); } }, onclick: e => { if (e.target === box) { sel.clear(); paint(); } }, ...dropper(() => S.root) });
  el = h('div.view', h('div.vhead', h('h3#ptitle', ''), btn('filePlus', 'Новый файл', () => create(false)), btn('folderPlus', 'Новая папка', () => create(true)), btn('refresh', 'Обновить', refresh), btn('collapse', 'Свернуть все папки', () => { open.clear(); render(); })), h('div', { style: 'padding:0 10px 6px;display:flex' }, h('div.grow', { style: 'display:flex' }, (f.style.flex = 1, f))), box);
  return el;
}
export async function openRoot() {
  open = new Set(); cache.clear(); sel.clear(); filter = '';
  el.querySelector('#ptitle').textContent = S.name;
  await refresh();
}
export async function refresh() {
  await load(S.root);
  for (const d of [...open]) await load(d).catch(() => open.delete(d));
  if (filter) all = await call('walk');
  render(); gitLater();
}
const load = async d => cache.set(d, await call('list', d));
const gitLater = debounce(async () => { git = await call('git').catch(() => null); fire('git', git); render(); }, 250);
on('fs', async names => {
  const dirs = new Set(names.map(n => dir(abs(n))));
  for (const d of dirs) if (cache.has(d)) await load(d).catch(() => { cache.delete(d); open.delete(d); });
  if (!editing) render();
  gitLater();
});
on('tab', t => { if (t && !t.ro) reveal(t.path); });
async function reveal(p) {
  if (!S.root || !p.startsWith(S.root + '/') || filter) return paint();
  for (let d = dir(p); d.length > S.root.length; d = dir(d)) if (!open.has(d)) { open.add(d); if (!cache.has(d)) await load(d).catch(() => {}); }
  sel = new Set([p]); last = p; render(); box.querySelector('.node.sel')?.scrollIntoView({ block: 'nearest' });
}
function render() {
  if (!S.root) return;
  const top = box.scrollTop, out = [];
  if (filter) for (const f of all.filter(x => x.toLowerCase().includes(filter)).slice(0, 400)) out.push(node({ name: f }, abs(f), 0));
  else {
    const walk = (d, depth) => {
      if (editing?.dir === d && !editing.path) out.push(input(depth));
      for (const f of cache.get(d) || []) {
        const p = d + '/' + f.name;
        out.push(editing?.path === p ? input(depth, f) : node(f, p, depth));
        if (f.dir && open.has(p)) walk(p, depth + 1);
      }
    };
    walk(S.root, 0);
    if (!out.length) out.push(h('div.empty', 'В папке пока пусто. Создай main.lua кнопкой выше.'));
  }
  fill(box, out); box.scrollTop = top; paint();
  box.querySelector('input')?.focus();
}
function gitOf(p, isDir) {
  if (!git) return '';
  if (git.all) return ' g-new';
  const r = rel(p), s = git.files[r] || git.files[r + '/'];
  if (s) return ' g-' + s;
  if (isDir) for (const k in git.files) if (k.startsWith(r + '/')) return ' g-mod';
  for (let d = r; d.includes('/');) { d = d.slice(0, d.lastIndexOf('/')); if (git.files[d + '/'] === 'new') return ' g-new'; }
  return '';
}
function node(f, p, depth) {
  return h('div.node', { 'data-p': p, 'data-d': f.dir ? 1 : '', draggable: true, class: (f.dir && open.has(p) ? 'open' : '') + (base(f.name).startsWith('.') ? ' hid' : '') + gitOf(p, f.dir), style: `padding-left:${6 + depth * 14}px`, title: p,
    onclick: e => pick(e, p, f.dir), ondblclick: () => !f.dir && E.open(p), oncontextmenu: e => { e.preventDefault(); e.stopPropagation(); if (!sel.has(p)) { sel = new Set([p]); last = p; paint(); } ctx(e, p, f.dir); },
    ondragstart: e => { if (!sel.has(p)) { sel = new Set([p]); paint(); } e.dataTransfer.setData('loveide/files', JSON.stringify([...sel])); e.dataTransfer.setData('text/plain', rel(p)); e.dataTransfer.effectAllowed = 'copyMove'; }, ...dropper(() => f.dir ? p : dir(p)) },
  f.dir ? icon('chevron', 'ch') : h('span', { style: 'width:13px' }), f.dir ? icon(open.has(p) ? 'folderOpen' : 'folder', 'c-violet') : fileIcon(p), h('span.nm', f.name), h('span.bdg'));
}
function dropper(where) {
  return {
    ondragover: e => { if (!e.dataTransfer.types.some(t => t === 'loveide/files' || t === 'Files')) return; e.preventDefault(); e.stopPropagation(); e.currentTarget.classList?.add('drop'); e.dataTransfer.dropEffect = modKey(e) || e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; },
    ondragleave: e => e.currentTarget.classList.remove('drop'),
    ondrop: guard(async e => {
      e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove('drop');
      const inner = e.dataTransfer.getData('loveide/files'), to = where(), list = inner ? JSON.parse(inner) : [...e.dataTransfer.files].map(f => window.ide.pathOf(f)).filter(Boolean);
      if (!list.length) return;
      await transfer(list, to, !!inner && !modKey(e));
    }),
  };
}
async function transfer(list, to, move) {
  const out = await call('transfer', list, to, move);
  if (move) for (const f of list) if (dir(f) !== to) await E.moved(f, out.find(o => base(o) === base(f)) || to + '/' + base(f));
  if (to !== S.root) open.add(to);
  sel = new Set(out); await refresh();
}
function paint() { const act = E.current()?.path; for (const n of box.querySelectorAll('.node[data-p]')) { n.classList.toggle('sel', sel.has(n.dataset.p)); n.classList.toggle('act', n.dataset.p === act); n.classList.toggle('cutted', !!clip?.cut && clip.list.includes(n.dataset.p)); } paintState(); }
/** Цвета: красный — ошибки, жёлтый — предупреждения, зелёный — изменено в git. Папка берёт худшее из того, что внутри. */
function paintState() {
  const bad = new Map();
  for (const [p, l] of problems) {
    const e = l.filter(m => m.severity === 8).length, w = l.filter(m => m.severity === 4).length; if (!e && !w) continue;
    for (let d = p; d.length > S.root.length; d = dir(d)) { const b = bad.get(d) || [0, 0]; b[0] += e; b[1] += w; bad.set(d, b); }
  }
  for (const n of box.querySelectorAll('.node[data-p]')) {
    const [e, w] = bad.get(n.dataset.p) || [0, 0], b = n.querySelector('.bdg'), g = n.classList.contains('g-new') ? 'новый файл' : n.classList.contains('g-mod') ? 'изменён' : '';
    n.classList.toggle('p-err', !!e); n.classList.toggle('p-warn', !e && !!w);
    if (b) b.textContent = n.dataset.d ? (e || w || g ? '•' : '') : [e || w || '', g && (g === 'изменён' ? 'M' : 'U')].filter(Boolean).join(' ');
    n.title = [n.dataset.p, e && `ошибок: ${e}`, w && `предупреждений: ${w}`, g && `git: ${n.dataset.d ? 'есть изменения' : g}`].filter(Boolean).join('\n');
  }
}
on('problems', () => { if (box && S.root) paintState(); });
on('winfocus', f => { if (f && S.root) gitLater(); });
async function toggle(p) { if (open.has(p)) open.delete(p); else { await load(p); open.add(p); } render(); }
const pick = guard(async (e, p, isDir) => {
  if (modKey(e)) { sel.has(p) ? sel.delete(p) : sel.add(p); last = p; return paint(); }
  if (e.shiftKey && last) { const l = sorted().map(n => n.dataset.p), a = l.indexOf(last), b = l.indexOf(p); sel = new Set(l.slice(Math.min(a, b), Math.max(a, b) + 1)); return paint(); }
  sel = new Set([p]); last = p;
  if (isDir) await toggle(p); else { paint(); E.open(p, undefined, undefined, false); }
  box.focus();
});
function create(isDir) {
  const p = last && sel.size ? last : S.root, n = box.querySelector(`.node[data-p="${CSS.escape(p)}"]`), d = p === S.root || n?.dataset.d ? p : dir(p);
  if (d !== S.root && !open.has(d)) { open.add(d); load(d).then(() => { editing = { dir: d, isDir }; render(); }); } else { editing = { dir: d, isDir }; render(); }
}
export const newFile = () => create(false);
function input(depth, f) {
  const e = editing, done = guard(async ok => {
    if (editing !== e) return;
    const v = i.value.trim(); editing = null;
    if (!ok || !v || f && v === f.name) return render();
    try {
      if (f) { const to = await call('rename', e.path, v); await E.moved(e.path, to); sel = new Set([to]); last = to; }
      else { const p = await call('create', e.dir, v, e.isDir); sel = new Set([p]); last = p; if (!e.isDir) E.open(p); }
    } finally { await refresh(); }
  });
  const i = h('input', { value: f?.name || '', placeholder: e.isDir ? 'имя папки' : 'имя.lua', onkeydown: k => { k.stopPropagation(); if (k.key === 'Enter') done(true); if (k.key === 'Escape') done(false); }, onblur: () => done(true), onclick: k => k.stopPropagation() });
  if (f) setTimeout(() => i.setSelectionRange(0, f.dir ? f.name.length : f.name.lastIndexOf('.') > 0 ? f.name.lastIndexOf('.') : f.name.length));
  return h('div.node', { style: `padding-left:${6 + depth * 14}px` }, h('span', { style: 'width:13px' }), icon(e.isDir || f?.dir ? 'folder' : 'file', 'c-dim'), i);
}
const rename = p => { editing = { path: p }; render(); };
const remove = guard(async () => {
  const l = [...sel].filter(p => ![...sel].some(q => p.startsWith(q + '/'))); if (!l.length) return;
  if (!await ask('Удалить в корзину?', l.length === 1 ? `«${base(l[0])}» можно будет вернуть из корзины системы.` : `${plural(l.length, 'объект', 'объекта', 'объектов')} можно будет вернуть из корзины системы.`, 'Удалить', 'danger')) return;
  for (const p of l) { await call('trash', p); E.removed(p); }
  sel.clear(); last = null; await refresh();
});
const paste = guard(async to => { if (!clip) return; const c = clip; if (c.cut) clip = null; await transfer(c.list, to, c.cut); });
const setClip = cut => { clip = { list: [...sel], cut }; paint(); };
function ctx(e, p, isDir) {
  const d = isDir ? p : dir(p), isRoot = p === S.root, one = sel.size <= 1;
  menu(e.clientX, e.clientY, [
    { label: 'Новый файл', icon: 'filePlus', run: () => { last = isRoot ? null : p; if (!isRoot) sel = new Set([p]); create(false); } }, { label: 'Новая папка', icon: 'folderPlus', run: () => { last = isRoot ? null : p; if (!isRoot) sel = new Set([p]); create(true); } }, '-',
    !isRoot && { label: 'Вырезать', icon: 'cut', key: 'Ctrl+X', run: () => setClip(true) }, !isRoot && { label: 'Копировать', icon: 'copy', key: 'Ctrl+C', run: () => setClip(false) }, { label: 'Вставить', icon: 'paste', key: 'Ctrl+V', disabled: !clip, run: () => paste(d) }, '-',
    !isRoot && one && { label: 'Переименовать', icon: 'edit', key: 'F2', run: () => rename(p) }, !isRoot && { label: 'Удалить', icon: 'trash', key: 'Del', run: remove },
    !isRoot && one && { label: 'Скопировать путь', icon: 'link', run: () => navigator.clipboard.writeText(rel(p)) }, { label: 'Открыть терминал здесь', icon: 'terminal', run: () => fire('term-here', d) }, { label: 'Показать в файловом менеджере', icon: 'external', run: () => call('reveal', p) }]);
}
function keys(e) {
  if (e.target.tagName === 'INPUT') return;
  const l = sorted(), i = l.findIndex(n => n.dataset.p === last), go = n => { if (n) { last = n.dataset.p; sel = new Set([last]); paint(); n.scrollIntoView({ block: 'nearest' }); } }, n = l[i];
  const ctrl = modKey(e) && { KeyC: () => setClip(false), KeyX: () => setClip(true), KeyV: () => paste(n ? n.dataset.d ? last : dir(last) : S.root) }[e.code];
  const f = ctrl || { ArrowDown: () => go(l[i + 1]), ArrowUp: () => go(l[Math.max(0, i - 1)]), ArrowRight: () => n?.dataset.d && !open.has(last) && toggle(last), ArrowLeft: () => n && (n.dataset.d && open.has(last) ? toggle(last) : go(l.find(x => x.dataset.p === dir(last)))), Enter: () => n && (n.dataset.d ? toggle(last) : E.open(last)), F2: () => n && rename(last), Delete: () => sel.size && remove() }[e.key];
  if (f) { e.preventDefault(); e.stopPropagation(); f(); }
}
