'use strict';
// Проверка готовой сборки: IDE сама себя запускает, открывает проект, терминал и MCP.
// LOVEIDE_TEST=<полный путь к этому файлу> SMOKE_OUT=<файл отчёта> LoveIDE
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const WIN = process.platform === 'win32', MAC = process.platform === 'darwin', OUT = process.env.SMOKE_OUT, sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => { const s = a.join(' '); console.log(s); if (OUT) fs.appendFileSync(OUT, s + '\n'); };

module.exports = async ({ win }) => {
  const js = c => win.webContents.executeJavaScript(`(async()=>{${c}})()`);
  const until = async (f, ms, what) => { const end = Date.now() + ms; for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('Не дождался: ' + what); await sleep(200); } };
  setTimeout(() => { log('ПРОВАЛ: проверка зависла'); process.exit(1); }, MAC ? 600000 : 240000);
  try {
    log('система', process.platform, process.arch, 'electron', process.versions.electron);
    await until(() => js(`return !!(window.__t && __t.S.boot && document.querySelector('#play'))`), 40000, 'интерфейс'); log('интерфейс: ок');
    const ps = () => new Promise(ok => cp.exec(WIN ? 'tasklist' : 'ps ax', (_, o) => ok(/native\/bin\/linux-|embed\.exe/i.test(o)))); if (MAC) log('окно для игры: на Mac игра идёт в своём окне, встраивания нет'); else { await until(ps, 10000, 'окно для игры'); log('окно для игры: ок'); }

    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loveide-проверка-'));
    await js(`const o = window.__out = { s: '' }; ide.on((n, d) => { if (n === 'term' && d.d) o.s += d.d; }); const t = await ide.call('termNew', { cols: 80, rows: 24, cwd: ${JSON.stringify(home)} }); setTimeout(() => ide.call('termWrite', t.id, ${JSON.stringify(WIN ? "echo ('smo' + 'ke-42')\r" : "echo smo'ke'-42\r")}), 3000)`);
    await until(() => js(`return __out.s.includes('smoke-42')`), 60000, 'терминал').catch(async e => { log('вывод терминала:', JSON.stringify((await js(`return __out.s`)).slice(-1500))); throw e; }); log('терминал: ок');

    const m = await js(`__t.S.set.mcp = true; return __t.Agent.applyMcp()`); if (!m.on) throw new Error('MCP: ' + m.error);
    const rpc = async (method, params) => { const r = await fetch(m.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + m.token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return (await r.json()).result; };
    const tool = async (name, args = {}) => { const r = await rpc('tools/call', { name, arguments: args }); return { bad: r.isError, text: r.content.map(c => c.text || '[картинка]').join('\n') }; };
    const must = async (name, args, want) => { const r = await tool(name, args); if (r.bad || want && !r.text.includes(want)) throw new Error(`${name}: ${r.text}`); log(`${name}: ок`); };
    if ((await rpc('tools/list')).tools.length < 40) throw new Error('MCP: мало инструментов');
    await must('project_create', { name: 'Проба', template: 'platformer', folder: home.replaceAll('\\', '/') });
    await must('file_write', { path: 'src/a.lua', text: 'return 1\n' }); await must('file_edit', { path: 'src/a.lua', edits: [{ old: '1', new: '2' }] }); await must('file_read', { path: 'src/a.lua' }, 'return 2');
    await must('terminal_run', { command: 'echo привет' }, 'привет'); for (let i = 0; i < 15; i++) await must('build', { targets: ['love'] }, '.love');

    // движок скачивается из сети, а видеокарты на сервере нет: это только для сведения
    // на Mac движок нужен для настоящей проверки моста, поэтому ставим его сами и показываем ошибку, если не вышло
    if (MAC) { const e = await js(`try { const l = await ide.call('checkEngines'); await ide.call('installEngine', l[0].sha); return 'ок' } catch (e) { return 'ошибка: ' + (e.message || e) }`); log('установка движка:', e); if (e !== 'ок') throw new Error(e); }
    const have = await until(() => js(`return (await ide.call('engines')).installed.some(e => e.host)`), MAC ? 420000 : 60000, 'движок').catch(e => { if (MAC) throw e; log(e.message); });
    if (have) { const r = await tool('game_run', { wait: 2 }); log('игра (для сведения):', r.text.slice(0, 1200)); if (MAC && !/"fps"/.test(r.text)) throw new Error('на Mac игра не отвечает мосту отладки'); }
    log('ВСЁ РАБОТАЕТ'); process.exit(0);
  } catch (e) { log('ПРОВАЛ:', e.stack); process.exit(1); }
};
