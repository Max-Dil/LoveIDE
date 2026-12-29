'use strict';
// Небольшая работа с zip: чтение, запись, символические ссылки, выравнивание (нужно для .apk).
const zlib = require('zlib');
const { UserError } = require('./util');

function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new UserError('Это не zip-архив');
  const n = buf.readUInt16LE(e + 10), out = [];
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new UserError('Повреждённый zip-архив');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const attr = buf.readUInt32LE(p + 38), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl), mode = attr >>> 16;
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    out.push({
      name, method, size, mode, dir: name.endsWith('/'), link: (mode & 0o170000) === 0o120000,
      get data() { const d = buf.subarray(start, start + csize); return method === 8 ? zlib.inflateRawSync(d) : Buffer.from(d); },
    });
    p += 46 + nl + xl + cl;
  }
  return out;
}

/** entries: [{name, data, store?, mode?, link?}]; align: {so, other} — выравнивание несжатых файлов */
function writeZip(entries, { align, level = 9 } = {}) {
  const parts = [], central = [];
  let pos = 0;
  const push = b => { parts.push(b); pos += b.length; };
  if (entries.length > 65535) throw new UserError('Слишком много файлов для zip (больше 65535)');
  for (const f of entries) {
    const name = Buffer.from(f.name), crc = zlib.crc32(f.data);
    let data = f.data, method = 0;
    if (!f.store && !f.link && f.data.length) {
      const z = zlib.deflateRawSync(f.data, { level });
      if (z.length < f.data.length) { data = z; method = 8; }
    }
    let extra = Buffer.alloc(0);
    if (align && method === 0) {
      const a = f.name.endsWith('.so') ? align.so : align.other;
      let pad = (a - (pos + 30 + name.length) % a) % a;
      if (pad > 0 && pad < 4) pad += a;
      if (pad) { extra = Buffer.alloc(pad); extra.writeUInt16LE(0xD935, 0); extra.writeUInt16LE(pad - 4, 2); }
    }
    const h = Buffer.alloc(30), at = pos;
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(method, 8);
    h.writeUInt16LE(0x0821, 10); h.writeUInt16LE(0x0221, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(f.data.length, 22);
    h.writeUInt16LE(name.length, 26); h.writeUInt16LE(extra.length, 28);
    push(h); push(name); push(extra); push(data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x0314, 4); h.copy(c, 6, 4, 30); c.writeUInt16LE(0, 30);
    const mode = f.link ? 0o120777 : 0o100000 | (f.mode || 0o644);
    c.writeUInt32LE((mode << 16) >>> 0, 38); c.writeUInt32LE(at, 42);
    central.push(c, name);
  }
  const start = pos;
  for (const c of central) push(c);
  if (pos > 0xfffffff0) throw new UserError('Сборка больше 4 ГБ, в zip она не поместится');
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10);
  e.writeUInt32LE(pos - start, 12); e.writeUInt32LE(start, 16);
  push(e);
  return Buffer.concat(parts);
}
module.exports = { readZip, writeZip };
