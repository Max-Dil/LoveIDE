// Окно «Разрешения Android»
import { h, icon, fill, modal, plural } from './util.js';
import { S } from './store.js';

const P = 'android.permission.', short = n => n.startsWith(P) ? n.slice(P.length) : n;
const KIND = { ask: 'спросит игрока', normal: 'даётся сразу', special: 'включают в настройках телефона' };
const groups = () => S.boot.android.groups.flatMap(g => g.items);
const isOn = (it, list) => it.names.every(n => list.includes(n));

/** Коротко, что включено: «Интернет, Вибрация и ещё 2». */
export function summary(list) {
  const on = groups().filter(i => isOn(i, list)), names = new Set(on.flatMap(i => i.names)), rest = list.filter(n => !names.has(n) && n !== P + 'BLUETOOTH').length;
  return [on.map(i => i.label).join(', '), rest && plural(rest, 'отдельное', 'отдельных', 'отдельных')].filter(Boolean).join(' и ') || 'Ничего не разрешено';
}

export function openPermissions(save, done) {
  let list = [...S.config.androidPermissions], query = '', saving = Promise.resolve();
  const store = patch => { saving = saving.then(() => save(patch)); };
  const set = next => { list = [...new Set(next)]; store({ androidPermissions: list }); paint(); };
  const toggle = (it, on) => {
    if (on) return set([...list, ...it.names]);
    // строки, общие с другими включёнными разрешениями, остаются
    const keep = new Set(groups().filter(x => x !== it && isOn(x, list)).flatMap(x => x.names));
    if (it.names.every(n => keep.has(n))) for (const x of groups()) if (x !== it && isOn(x, list) && it.names.some(n => x.names.includes(n))) for (const n of it.names) keep.delete(n);
    set(list.filter(n => !it.names.includes(n) || keep.has(n)));
  };
  const top = h('div'), raw = h('div.praw'), search = h('input', { placeholder: 'Поиск или своё, например com.example.permission.NAME', 'aria-label': 'Поиск разрешения', oninput: e => { query = e.target.value.trim(); paintRaw(); } });
  const sw = (checked, onchange) => h('input.sw', { type: 'checkbox', checked, onchange: e => onchange(e.target.checked) });
  const paintTop = () => fill(top, S.boot.android.groups.map(g => [h('div.sub', g.title), h('div.pgrid', g.items.map(it => h('label.perm', { title: it.names.map(short).join('\n') }, h('div.grow', h('b', it.label), it.ask.length || it.settings ? h('code', it.id) : null, h('small', it.note)), sw(isOn(it, list), v => toggle(it, v)))))]));
  const paintRaw = () => {
    const known = S.boot.android.all, own = list.filter(n => !known.some(k => k.name === n)).map(name => ({ name, kind: '' }));
    const q = query.toUpperCase(), show = [...own, ...known].filter(k => k.name.toUpperCase().includes(q)).sort((a, b) => list.includes(b.name) - list.includes(a.name));
    const can = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(query) && !show.some(k => k.name === query);
    fill(raw, can && h('button.small', { onclick: () => { const n = query; search.value = query = ''; set([...list, n]); } }, icon('plus'), 'Добавить ' + query),
      show.map(k => h('label.opt', h('span', short(k.name), h('small', KIND[k.kind] || 'своё')), sw(list.includes(k.name), v => set(v ? [...list, k.name] : list.filter(n => n !== k.name))))),
      !show.length && !can && h('div.dim', 'Такого разрешения нет в списке. Своё пиши полностью, с точками.'));
  };
  const paint = () => { const f = document.activeElement?.closest('label')?.textContent; paintTop(); paintRaw(); if (f) [...box.el.querySelectorAll('label')].find(l => l.textContent === f)?.querySelector('input')?.focus(); };
  const ask = h('select', { onchange: e => { S.config.androidAsk = e.target.value; store({ androidAsk: e.target.value }); hint(); } }, [['start', 'При первом запуске игры'], ['code', 'Когда попросит код игры']].map(([v, t]) => h('option', { value: v, selected: v === S.config.androidAsk }, t)));
  const note = h('div.dim'), hint = () => fill(note, S.config.androidAsk === 'code' ? 'Спроси сам, когда доступ понадобится:' : 'Игра спросит сама. Проверить ответ или спросить ещё раз можно из кода:');
  hint();
  const code = h('pre.pcode', 'if love.system.requestPermission then            -- есть только на Android\n  love.system.requestPermission("files")\nend\nfunction love.permission(name, granted) end      -- ответ игрока\nlove.system.hasPermission("files")               -- true, если доступ есть');
  const box = modal({ title: 'Разрешения Android', cls: 'wide', onclose: () => saving.then(done), body: [
    h('div.dim', 'Включай только то, что нужно игре: лишние вопросы пугают игроков, а Google Play требует объяснений.'), top,
    h('label.set', h('div', 'Когда спрашивать игрока', h('small', 'Камера, файлы и другие важные разрешения работают только после его согласия')), ask), note, code,
    h('details.pall', h('summary', 'Все разрешения Android'), h('div.dim', 'Для своих библиотек и особых случаев. Разрешений только для системных программ здесь нет: обычной игре телефон их не даст.'), search, raw)] });
  paint();
}
