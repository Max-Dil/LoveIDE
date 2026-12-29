// Боковые панели: поиск, сборка, движок.
import { openPermissions, summary } from './perms.js';
import { call, on, fire, h, icon, btn, fill, base, toast, guard, ask, modal, fileIcon, debounce, size, ago, plural } from './util.js';
import { S, rel, abs, saveSettings } from './store.js';
import * as E from './editor.js';

/* ---- поиск ---- */
let qIn, toIn;
export function buildSearch() {
  const q = { regex: false, word: false, cased: false }, out = h('div.scroll', { style: 'padding:0 6px 20px' }), note = h('div.lbl'); let last = null, my = 0;
  qIn = h('input', { placeholder: 'Искать по проекту', oninput: () => go(), onkeydown: e => { if (e.key === 'Enter') go.now(); } });
  const to = toIn = h('input', { placeholder: 'Заменить на' }), inc = h('input', { placeholder: 'Только файлы: *.lua, src/*', oninput: () => go() });
  const go = debounce(guard(async () => {
    const n = ++my; if (!qIn.value) { fill(out); note.textContent = ''; return; }
    if (E.anyDirty().length) await E.saveAll(true);
    const r = await call('search', { ...q, query: qIn.value, include: inc.value }); if (n !== my) return; last = r;
    note.textContent = r.total ? `${plural(r.total, 'совпадение', 'совпадения', 'совпадений')} в ${plural(r.files.length, 'файле', 'файлах', 'файлах')}${r.cut ? ' (показаны первые)' : ''}` : 'Ничего не найдено';
    fill(out, r.files.map(f => { const b = h('div', f.hits.map(x => h('div.hit', { title: `${f.file}:${x.line}`, onclick: () => E.open(abs(f.file), x.line, x.col).then(() => E.editor().setSelection({ startLineNumber: x.line, startColumn: x.col, endLineNumber: x.line, endColumn: x.col + x.len })) }, x.text.slice(0, x.at).trimStart(), h('mark', x.text.substr(x.at, x.len)), x.text.slice(x.at + x.len)))); return h('div', h('div.node.open', { onclick: e => { const s = b.style.display === 'none'; b.style.display = s ? '' : 'none'; e.currentTarget.classList.toggle('open', s); } }, icon('chevron', 'ch'), fileIcon(f.file), h('span.nm', f.file), h('span.dim', f.hits.length)), b); }));
  }), 220);
  const flag = (k, ic, t) => { const b = btn(ic, t, () => { q[k] = !q[k]; b.classList.toggle('on', q[k]); go.now(); }); return b; };
  return h('div.view', h('div.vhead', h('h3', 'Поиск')), h('div.pad.nogrow', h('div.in.tools', qIn, h('div.t', flag('cased', 'caseIcon', 'Учитывать регистр'), flag('word', 'word', 'Слово целиком'), flag('regex', 'regex', 'Регулярное выражение'))), h('div.in', to, h('button.small', { style: 'margin-left:6px', onclick: guard(async () => {
    if (!last?.total) return toast('Сначала найди, что заменить');
    if (!await ask('Заменить везде?', `«${qIn.value}» → «${to.value}»\n${plural(last.total, 'место', 'места', 'мест')} в ${plural(last.files.length, 'файле', 'файлах', 'файлах')}. Отменить это одной кнопкой нельзя.`, 'Заменить')) return;
    const r = await call('replaceAll', { ...q, query: qIn.value }, to.value, last.files.map(f => f.file)); toast(`Заменено: ${r.n}`, 'ok'); setTimeout(() => go.now(), 300);
  }) }, 'Заменить')), h('div.in', inc), note), out);
}
export const focusReplace = () => { focusSearch(); if (qIn.value) toIn.focus(); };
export const focusSearch = () => { const s = E.editor()?.getModel()?.getValueInRange(E.editor().getSelection()); if (s && !s.includes('\n')) { qIn.value = s; qIn.dispatchEvent(new Event('input')); } qIn.focus(); qIn.select(); };

/* ---- сборка ---- */
const T = { love: ['heart', '.love', 'Для любой системы, где есть LÖVE'], 'linux-x64': ['tux', 'Linux x86_64', 'AppImage, обычные компьютеры'], 'linux-arm64': ['cpu', 'Linux ARM64', 'AppImage, Raspberry Pi и другие'], 'linux-ia32': ['tux', 'Linux 32 бита', 'AppImage, старые компьютеры'], 'win-x64': ['windows', 'Windows x64', 'zip с .exe'], 'win-arm64': ['windows', 'Windows ARM64', 'zip с .exe'], 'win-ia32': ['windows', 'Windows 32 бита', 'zip с .exe'], macos: ['apple', 'macOS', 'Intel и Apple Silicon в одной .app'], android: ['phone', 'Android', '.apk: arm64, arm, x86_64'] };
let picked, rows = {}, building = false, cfgBox;
export function buildBuild() {
  picked = new Set([S.boot.host]);
  const list = h('div', { style: 'display:flex;flex-direction:column;gap:5px' }, S.boot.targets.map(t => { const [ic, n, d] = T[t]; rows[t] = h('div.tgt', { onclick: () => { if (building) return; picked.has(t) ? picked.delete(t) : picked.add(t); paint(); } }, icon(ic, 'c-blue'), h('div.grow', h('b', n), h('div.d', d))); rows[t].d = d; return rows[t]; }));
  const paint = () => { for (const t in rows) rows[t].classList.toggle('on', picked.has(t)); go.textContent = building ? 'Идёт сборка…' : picked.size ? `Собрать: ${picked.size}` : 'Выбери, что собрать'; go.disabled = building || !picked.size; };
  const go = h('button.primary', { onclick: guard(async () => { if (!await E.saveAll()) return; building = true; for (const t in rows) status(t, rows[t].d); paint(); try { await call('build', [...picked]); } finally { building = false; paint(); } }) });
  const status = (t, text, cls = '', act) => { rows[t].classList.toggle('run', cls === 'run'); const d = rows[t].querySelector('.d'); d.className = 'd ' + (cls === 'fail' ? 'err' : ''); d.textContent = text; rows[t].querySelectorAll('button').forEach(b => b.remove()); if (act) rows[t].append(...act); };
  on('build', m => {
    if (m.e === 'target') { if (m.state === 'run') status(m.target, 'Собираю…', 'run'); if (m.state === 'ok') { const f = m.file; status(m.target, `${base(f)} · ${size(m.size)} · ${(m.ms / 1000).toFixed(1)} с`, 'ok', [m.target === 'android' && S.boot.tools.adb && btn('phone', 'Поставить на телефон и запустить', guard(async e => { e.stopPropagation(); toast('Ставлю на телефон…'); await call('installApk', f); toast('Игра запущена на телефоне', 'ok'); })), btn('folder', 'Показать файл', e => { e.stopPropagation(); call('reveal', f); })].filter(Boolean)); } if (m.state === 'fail') status(m.target, m.error, 'fail'); }
    if (m.e === 'say') status(m.target, m.text, 'run');
    if (m.e === 'done') toast(m.ok === m.total ? `Готово: ${plural(m.ok, 'сборка', 'сборки', 'сборок')}` : `Собрано ${m.ok} из ${m.total}, причина видна в списке`, m.ok === m.total ? 'love' : 'warn', [['Открыть папку', () => call('openPath', m.dir)]]);
  });
  const quick = (n, l) => h('button.small', { onclick: () => { picked = new Set(l); paint(); } }, n), all = S.boot.targets;
  cfgBox = h('div', { style: 'display:flex;flex-direction:column;gap:9px' });
  const el = h('div.view', h('div.vhead', h('h3', 'Сборка игры'), btn('folder', 'Папка со сборками', () => call('openPath', abs(S.config.out)).then(e => e && toast('Сборок ещё нет')))), h('div.scroll', h('div.pad', h('div.row', { style: 'flex-wrap:wrap' }, quick('Все', all), quick('Linux', all.filter(t => t.startsWith('linux'))), quick('Windows', all.filter(t => t.startsWith('win'))), quick('macOS', ['macos']), quick('Android', ['android'])), list, go, h('h3', { style: 'margin:12px 0 0;font-size:13px' }, 'О игре'), cfgBox)));
  paint(); return el;
}
export function paintConfig() {
  const c = S.config, save = patch => call('saveConfig', patch).then(r => { S.config = r; }, e => toast(e.message, 'error'));
  const f = (k, label, ph, conv = v => v.trim()) => h('label.field', h('span', label), h('input', { value: Array.isArray(c[k]) ? c[k].join(', ') : c[k], placeholder: ph, onchange: e => save({ [k]: conv(e.target.value) }) }));
  const ic = h('input', { value: c.icon, placeholder: 'сердечко LÖVE', onchange: e => save({ icon: e.target.value.trim() }) });
  const perms = h('div.dim', summary(c.androidPermissions));
  fill(cfgBox, f('title', 'Название', 'Моя игра'), f('name', 'Имя файла (латиницей)', 'MyGame'), f('version', 'Версия', '1.0.0'), f('author', 'Автор', ''), h('label.field', h('span', 'Иконка, PNG'), h('div.in', ic, h('button.small', { style: 'margin-left:6px', onclick: async () => { const p = await call('pickFile', 'Иконка игры', ['png', 'jpg', 'jpeg']); if (p) { ic.value = rel(p); save({ icon: rel(p) }); } } }, 'Выбрать'))),
    f('package', 'Имя пакета (Android, macOS)', 'org.mygame.app'), h('label.field', h('span', 'Поворот экрана на телефоне'), h('select', { onchange: e => save({ orientation: e.target.value }) }, [['landscape', 'Горизонтально'], ['portrait', 'Вертикально'], ['any', 'Как повернут']].map(([v, t]) => h('option', { value: v, selected: v === c.orientation }, t)))), h('div.field', h('span', 'Разрешения Android'), perms, h('button', { onclick: () => openPermissions(save, () => { perms.textContent = summary(S.config.androidPermissions); }) }, icon('phone'), 'Настроить разрешения')), f('exclude', 'Не класть в сборку', '*.psd, *.md', v => v.split(',').map(s => s.trim()).filter(Boolean)), h('div.lbl', 'Ключ подписи Android лежит в ', h('a', { style: 'color:var(--blue);cursor:pointer', onclick: () => call('openPath', S.boot.keys) }, 'папке ключей'), '. Сделай копию: без него обновление не встанет поверх старой игры.'));
}

/* ---- движок ---- */
let engBox, prog = {};
export function buildEngine() { engBox = h('div.pad'); const el = h('div.view', h('div.vhead', h('h3', 'Движок LÖVE'), btn('refresh', 'Проверить GitHub', guard(async () => { await call('checkEngines'); await paintEngines(); toast('Список сборок обновлён', 'ok'); }))), h('div.scroll', engBox)); return el; }
on('progress', p => { if (p.done) delete prog[p.id]; else prog[p.id] = p; fire('progress-ui', Object.values(prog)); if (!drawT) drawT = setTimeout(() => { drawT = 0; paintProg(); }, 80); });
let drawT = 0, progBox = h('div', { style: 'display:flex;flex-direction:column;gap:8px' });
const paintProg = () => fill(progBox, Object.values(prog).map(p => h('div', h('div.row', h('span.grow', p.label), h('span.dim', p.total ? `${size(p.got)} из ${size(p.total)}` : size(p.got))), h('div.bar2', h('i', { style: `width:${p.total ? 100 * p.got / p.total : 30}%` })))));
export async function paintEngines() {
  if (!engBox) return;
  const e = await call('engines'), have = new Map(e.installed.map(x => [x.sha, x])), all = [...(e.remote?.list || [])];
  for (const x of e.installed) if (!all.some(r => r.sha === x.sha)) all.push(x);
  const pin = S.config?.engine || 'latest', cur = pin === 'latest' ? e.installed.find(x => x.host)?.sha : pin;
  const setPin = async v => { S.config = await call('saveConfig', { engine: v }); paintEngines(); fire('engine'); };
  fill(engBox, progBox, h('div.lbl', { style: 'line-height:1.5' }, 'Сборки берутся из GitHub Actions ветки main. Это LÖVE 12, а когда выйдет следующая версия, сюда придёт и она.'),
    S.root && h('label.field', h('span', 'Версия для этого проекта'), h('select', { onchange: x => setPin(x.target.value) }, h('option', { value: 'latest', selected: pin === 'latest' }, 'Самая новая из установленных'), e.installed.filter(x => x.host).map(x => h('option', { value: x.sha, selected: pin === x.sha }, `${x.sha.slice(0, 8)} · ${new Date(x.date).toLocaleDateString('ru')}`)))),
    all.slice(0, 20).map(r => { const i = have.get(r.sha); return h('div.tgt', { class: r.sha === cur ? 'on' : '', style: 'cursor:default', title: r.title }, icon(i?.host ? 'heart' : 'download', i?.host ? 'c-pink' : 'c-dim'), h('div.grow', h('b', r.sha.slice(0, 8), h('span.dim', { style: 'font-weight:400' }, ' · ' + ago(r.date))), h('div.d', { style: 'white-space:nowrap' }, r.title || '')), i?.host ? r.sha !== cur && btn('trash', 'Удалить с диска', guard(async () => { if (await ask('Удалить движок?', `${r.sha.slice(0, 8)} исчезнет с диска. Скачать его снова можно, пока он есть на GitHub.`, 'Удалить', 'danger')) { await call('removeEngine', r.sha); paintEngines(); } })) : h('button.small', { onclick: guard(async b => { b.target.disabled = true; try { await call('installEngine', r.sha); toast('Движок установлен', 'love'); fire('engine'); } finally { paintEngines(); } }) }, 'Скачать')); }),
    !all.length && h('div.empty', 'Список пуст. Нажми кнопку обновления справа вверху.'),
    h('h3', { style: 'margin:12px 0 0;font-size:13px' }, '32-битные движки'), h('div.lbl', { style: 'line-height:1.5' }, 'В CI их нет, поэтому LoveIDE собирает их сама в docker. Одна сборка занимает 10–20 минут.'),
    ['linux-ia32', 'win-ia32'].map(t => h('div.tgt', { style: 'cursor:default' }, icon('cpu', e.ia32[t] ? 'c-pink' : 'c-dim'), h('div.grow', h('b', t === 'linux-ia32' ? 'Linux 32 бита' : 'Windows 32 бита'), h('div.d', e.ia32[t] ? 'есть, версия ' + e.ia32[t].slice(0, 8) : 'ещё не собран')), cur && e.ia32[t] !== cur && h('button.small', { disabled: !S.boot.tools.docker, title: S.boot.tools.docker ? '' : 'Нужен docker', onclick: guard(async b => { b.target.disabled = true; b.target.textContent = 'Собираю…'; try { await call('build32', t, cur); toast('32-битный движок готов', 'love'); } finally { paintEngines(); } }) }, 'Собрать'))));
}
on('engine', paintEngines);
export async function checkUpdates(silent = true) {
  if (S.set.engineUpdate === 'never' && silent) return;
  const e = await call('engines'), have = e.installed.filter(x => x.host);
  if (!have.length) return;
  let list; try { list = await call('checkEngines'); } catch { return; }
  paintEngines();
  const n = list[0]; if (!n || have.some(x => x.sha === n.sha)) return;
  const get = guard(async () => { await call('installEngine', n.sha); toast(`Движок обновлён до ${n.sha.slice(0, 8)}`, 'love'); fire('engine'); paintEngines(); });
  if (S.set.engineUpdate === 'auto') return get();
  toast(`На GitHub новая сборка LÖVE: ${n.sha.slice(0, 8)}, ${ago(n.date)}.\n${n.title}`, 'love', [['Обновить', get]]);
}
/** Первый запуск: движка ещё нет. */
export function firstEngine(then) {
  if (document.querySelector('.modal.first')) return;
  const p = h('div', { style: 'min-height:44px;display:flex;flex-direction:column;justify-content:center;gap:8px' }), msg = h('p.ask', 'LoveIDE скачивает свежую сборку LÖVE 12 с GitHub. Это около 8 МБ и нужно один раз.');
  const m = modal({ title: 'Скачиваю движок', cls: 'first', body: [msg, p], dismiss: false }), off = setInterval(() => p.replaceChildren(progBox.cloneNode(true)), 150);
  const go = async () => { try { fill(p); const l = await call('checkEngines'); await call('installEngine', l[0].sha); clearInterval(off); m.close(); toast('Движок LÖVE готов', 'love'); fire('engine'); paintEngines(); then?.(); } catch (e) { clearInterval(off); msg.textContent = e.message; fill(p, h('div.row', h('button.primary', { onclick: () => { m.close(); firstEngine(then); } }, 'Повторить'), h('button', { onclick: () => m.close() }, 'Позже'))); } };
  go();
}
