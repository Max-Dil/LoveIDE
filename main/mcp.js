'use strict';
// Сервер MCP: через него ИИ-агенты (Claude Code, Codex, Cursor и другие) работают в этой IDE.
// Здесь только протокол и защита. Сами инструменты живут в интерфейсе, в ui/src/agent.js.
const http = require('http'), path = require('path'), crypto = require('crypto');
const { DATA, readJson, writeAtomic } = require('./util');

const FILE = path.join(DATA, 'mcp.json');
// с 2026-07-28 у протокола нет рукопожатия, более старые версии начинают с initialize
const MODERN = ['2026-07-28'], LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/', LIMIT = 20e6, HANG = 15 * 60e3;
let server = null, port = 0, error = '', client = null, info = {}, emit = () => {}, seq = 0;
const waits = new Map();

function token(fresh) {
  let t = !fresh && readJson(FILE, {}).token;
  if (!t) { t = crypto.randomBytes(24).toString('hex'); writeAtomic(FILE, JSON.stringify({ token: t }), 0o600); }
  return t;
}
const state = () => ({ on: !!server, port, error, client, token: server ? token() : '', url: `http://127.0.0.1:${port}/mcp` });
const changed = () => emit('mcp-state', state());

/** Включить, выключить или перенести на другой порт. */
async function set(on, want) {
  if (server && (!on || want !== port)) { const s = server; server = null; client = null; await new Promise(ok => { s.close(ok); s.closeAllConnections(); }); }
  error = '';
  if (on && !server) {
    port = want;
    const s = http.createServer((q, r) => serve(q, r).catch(e => { console.error(e); if (!r.headersSent) reply(r, 500, rpcError(null, -32603, 'Ошибка внутри LoveIDE')); }));
    try {
      await new Promise((ok, bad) => { s.once('error', bad); s.listen(port, '127.0.0.1', ok); });
      s.on('error', e => console.error(e)); server = s;
    } catch (e) { error = e.code === 'EADDRINUSE' ? `Порт ${port} занят другой программой, выбери другой` : e.message; }
  }
  changed(); return state();
}
function renew() { token(true); client = null; server?.closeAllConnections(); changed(); return state(); }

/** Спросить интерфейс. Ответ приходит через answer(). */
function ask(name, args) {
  return new Promise((ok, bad) => {
    const id = ++seq, t = setTimeout(() => { waits.delete(id); bad(new Error('LoveIDE не ответила')); }, HANG);
    waits.set(id, { ok: v => { clearTimeout(t); ok(v); }, bad: e => { clearTimeout(t); bad(e); } });
    emit('mcp-call', { id, name, args });
  });
}
function answer(id, r) { const w = waits.get(id); waits.delete(id); w?.ok(r); }
/** Страница перезагрузилась: на старые вопросы уже никто не ответит. */
function drop() { for (const w of waits.values()) w.bad(new Error('Окно LoveIDE перезагрузилось, повтори вызов')); waits.clear(); }

const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data && { data }) } });
function reply(r, status, body, headers) {
  r.writeHead(status, { ...(body && { 'Content-Type': 'application/json; charset=utf-8' }), 'Cache-Control': 'no-store', ...headers });
  r.end(body ? JSON.stringify(body) : undefined);
}
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
function allowed(q) {
  const m = /^Bearer\s+(\S+)$/i.exec(q.headers.authorization || ''), sum = s => crypto.createHash('sha256').update(s).digest();
  return !!m && crypto.timingSafeEqual(sum(m[1]), sum(token()));
}
async function serve(q, r) {
  // чужой сайт в браузере не должен достучаться до IDE, даже подменив адрес в DNS
  let origin = q.headers.origin; if (origin) try { origin = new URL(origin).host; } catch { origin = '?'; }
  if (!LOCAL.test(q.headers.host || '') || origin && !LOCAL.test(origin)) return reply(r, 403, rpcError(null, -32600, 'Запросы с других сайтов запрещены'));
  if (q.url.split('?')[0] !== '/mcp') return reply(r, 404);
  if (!allowed(q)) return reply(r, 401, rpcError(null, -32600, 'Неверный ключ доступа. Он показан в LoveIDE: Настройки → ИИ-агенты'), { 'WWW-Authenticate': 'Bearer' });
  if (q.method !== 'POST') return reply(r, 405, null, { Allow: 'POST' });
  const parts = []; let n = 0;
  for await (const c of q) { if ((n += c.length) > LIMIT) return reply(r, 413, rpcError(null, -32600, 'Слишком большой запрос'), { Connection: 'close' }); parts.push(c); }
  let m; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return reply(r, 400, rpcError(null, -32700, 'Это не JSON')); }
  if (Array.isArray(m)) {                       // пачки запросов были только в версии 2025-03-26
    const out = (await Promise.all(m.map(x => handle(x)))).filter(Boolean).map(x => x[1]);
    return out.length ? reply(r, 200, out) : reply(r, 202);
  }
  const a = await handle(m, q.headers);
  if (a) reply(r, ...a); else reply(r, 202);
}
function seen(c) { if (!c?.name) return; const was = client?.name; client = { name: String(c.title || c.name).slice(0, 60), at: Date.now() }; if (was !== client.name) changed(); }

/** Ответ на одно сообщение: [код HTTP, тело] или null для уведомлений. */
async function handle(m, headers = {}) {
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return m && 'id' in m && ('result' in m || 'error' in m) ? null : [400, rpcError(null, -32600, 'Неверный запрос')];
  if (m.id === undefined) return null;
  const p = m.params || {}, meta = p._meta || {}, want = meta[META + 'protocolVersion'], modern = want !== undefined;
  const good = result => [200, { jsonrpc: '2.0', id: m.id, result: modern ? { resultType: 'complete', ...result, _meta: { [META + 'serverInfo']: info } } : result }], fail = (status, ...e) => [modern ? status : 200, rpcError(m.id, ...e)];
  if (modern) {
    const h = headers['mcp-protocol-version'], bad = (k, v) => headers[k] !== undefined && headers[k] !== v;
    if (h !== want || bad('mcp-method', m.method) || m.method === 'tools/call' && bad('mcp-name', p.name)) return [400, rpcError(m.id, -32020, 'Header mismatch: заголовки не совпадают с телом запроса')];
    if (!MODERN.includes(want)) return [400, rpcError(m.id, -32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: want })];
    seen(meta[META + 'clientInfo']);
  }
  const cache = modern ? { ttlMs: 60000, cacheScope: 'private' } : {}, capabilities = { tools: {} };
  switch (m.method) {
    case 'initialize': seen(p.clientInfo); return good({ protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities, serverInfo: info, instructions: await ask('$about') });
    case 'server/discover': return good({ supportedVersions: [...MODERN, ...LEGACY], capabilities, instructions: await ask('$about'), ...cache });
    case 'ping': return good({});
    case 'tools/list': return good({ tools: await ask('$list'), ...cache });
    case 'tools/call': {
      const r = await ask(p.name, p.arguments || {}).catch(e => ({ content: [{ type: 'text', text: e.message }], isError: true }));
      return r.unknown ? fail(400, -32602, `Нет инструмента «${p.name}»`) : good(r);
    }
  }
  return fail(404, -32601, 'Method not found');
}
module.exports = { set, renew, state, answer, drop, setup(o) { emit = o.emit; info = o.info; } };
