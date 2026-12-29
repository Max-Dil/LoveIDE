'use strict';
// Образы squashfs без внешних программ. На Windows иначе не открыть и не собрать AppImage: mksquashfs там нет,
// а символические ссылки и права Linux на диске Windows не сохранить, поэтому всё держим в памяти.
// Дерево — список [{ path, mode, dir | link | data }], пути через «/», папки раньше содержимого.
const zlib = require('zlib');
const { UserError } = require('./util');
const MAGIC = 0x73717368, META = 8192, BLOCK = 131072, NONE = 0xffffffff, RAW = 0x1000000;

function readSquash(img) {
  if (img.length < 96 || img.readUInt32LE(0) !== MAGIC) throw new UserError('Это не образ squashfs');
  const block = img.readUInt32LE(12), comp = img.readUInt16LE(20), root = img.readBigUInt64LE(32);
  const inodes = Number(img.readBigUInt64LE(64)), dirs = Number(img.readBigUInt64LE(72)), frags = img.readBigUInt64LE(80);
  const unpack = { 1: zlib.inflateSync, 6: zlib.zstdDecompressSync }[comp];
  if (!unpack) throw new UserError(`Образ движка сжат неизвестным способом (${comp}), LoveIDE нужно обновить`);
  const cache = new Map();
  const meta = at => {
    if (!cache.has(at)) {
      const h = img.readUInt16LE(at), n = h & 0x7fff, d = img.subarray(at + 2, at + 2 + n);
      cache.set(at, { data: h & 0x8000 ? d : unpack(d), next: at + 2 + n });
    }
    return cache.get(at);
  };
  /** Читать подряд n байт таблицы, начиная с блока at и смещения off. */
  const reader = (at, off) => n => {
    const parts = [];
    while (n > 0) {
      const m = meta(at);
      if (off >= m.data.length) { off -= m.data.length; at = m.next; continue; }
      const d = m.data.subarray(off, off + n);
      parts.push(d); n -= d.length; off += d.length;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  };
  const piece = (at, size) => { const n = size & (RAW - 1), d = img.subarray(at, at + n); return size & RAW ? d : unpack(d); };
  const fragment = i => {
    const f = reader(Number(img.readBigUInt64LE(Number(frags) + (i >> 9) * 8)), (i & 511) * 16)(16);
    return piece(Number(f.readBigUInt64LE(0)), f.readUInt32LE(8));
  };
  const out = [];
  const visit = (ref, path) => {
    const get = reader(inodes + Math.floor(ref / 65536), ref % 65536), h = get(16), type = h.readUInt16LE(0), mode = h.readUInt16LE(2);
    if (type === 1 || type === 8) {
      if (path) out.push({ path, mode, dir: true });
      let start, size, off;
      if (type === 1) { const b = get(16); start = b.readUInt32LE(0); size = b.readUInt16LE(8); off = b.readUInt16LE(10); }
      else { const b = get(24); size = b.readUInt32LE(4); start = b.readUInt32LE(8); off = b.readUInt16LE(18); }
      const rd = reader(dirs + start, off);
      for (let left = size - 3; left > 0;) {
        const g = rd(12), count = g.readUInt32LE(0) + 1, base = g.readUInt32LE(4); left -= 12;
        for (let i = 0; i < count; i++) {
          const e = rd(8), n = e.readUInt16LE(6) + 1, name = rd(n).toString('utf8'); left -= 8 + n;
          visit(base * 65536 + e.readUInt16LE(0), path ? `${path}/${name}` : name);
        }
      }
    } else if (type === 2 || type === 9) {
      let at, size, frag, foff;
      if (type === 2) { const b = get(16); at = b.readUInt32LE(0); frag = b.readUInt32LE(4); foff = b.readUInt32LE(8); size = b.readUInt32LE(12); }
      else { const b = get(40); at = Number(b.readBigUInt64LE(0)); size = Number(b.readBigUInt64LE(8)); frag = b.readUInt32LE(28); foff = b.readUInt32LE(32); }
      const n = frag === NONE ? Math.ceil(size / block) : Math.floor(size / block), list = n ? get(n * 4) : null, parts = [];
      for (let i = 0; i < n; i++) {
        const s = list.readUInt32LE(i * 4), want = Math.min(block, size - i * block);
        parts.push(s ? piece(at, s) : Buffer.alloc(want));       // 0 — сплошные нули, в образе их нет
        at += s & (RAW - 1);
      }
      if (frag !== NONE) parts.push(fragment(frag).subarray(foff, foff + size % block));
      out.push({ path, mode, data: Buffer.concat(parts) });
    } else if (type === 3 || type === 10) out.push({ path, mode, link: get(get(8).readUInt32LE(4)).toString('utf8') });
    // устройств и каналов в движке нет
  };
  visit(Number(root), '');
  return out;
}

function writeSquash(tree) {
  const root = { kids: new Map(), mode: 0o755, dir: true };
  const at = parts => parts.reduce((d, n) => { if (!d.kids.has(n)) d.kids.set(n, { kids: new Map(), mode: 0o755, dir: true }); return d.kids.get(n); }, root);
  for (const e of tree) {
    const p = e.path.split('/'), name = p.pop(), d = at(p);
    d.kids.set(name, e.dir ? { mode: e.mode, dir: true, kids: d.kids.get(name)?.kids || new Map() } : { mode: e.mode, link: e.link, data: e.data });
  }
  const pack = d => { const z = zlib.zstdCompressSync(d, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 15 } }); return z.length < d.length ? z : null; };
  const body = []; let pos = 96, count = 0;
  /** Таблица из блоков по 8 КБ. */
  const table = () => {
    const parts = []; let cur = Buffer.alloc(0), start = 0;
    const flush = d => { const z = pack(d), h = Buffer.alloc(2); h.writeUInt16LE(z ? z.length : d.length | 0x8000); parts.push(h, z || d); start += 2 + (z || d).length; };
    return {
      where: () => ({ start, off: cur.length }),
      add(b) { cur = Buffer.concat([cur, b]); while (cur.length >= META) { flush(cur.subarray(0, META)); cur = cur.subarray(META); } },
      end() { if (cur.length) flush(cur); cur = Buffer.alloc(0); return Buffer.concat(parts); },
    };
  };
  const inodes = table(), dirs = table();
  const time = Math.floor(Date.now() / 1000);
  const head = (type, node) => { const b = Buffer.alloc(16); b.writeUInt16LE(type, 0); b.writeUInt16LE(node.mode & 0o7777, 2); b.writeUInt32LE(time, 8); b.writeUInt32LE(node.id, 12); return b; };
  const order = (a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0]));
  const number = d => { for (const [, n] of [...d.kids].sort(order)) { if (n.dir) number(n); n.id = ++count; } };
  number(root); root.id = ++count;
  const put = (node, parent) => {
    if (node.dir) {
      const kids = [...node.kids].sort(order);
      for (const [, k] of kids) put(k, node);
      const from = dirs.where(); let size = 0;
      for (let i = 0; i < kids.length;) {
        const first = kids[i][1], run = [];
        while (i < kids.length && run.length < 256 && kids[i][1].at.start === first.at.start && Math.abs(kids[i][1].id - first.id) < 32768) run.push(kids[i++]);
        const h = Buffer.alloc(12); h.writeUInt32LE(run.length - 1, 0); h.writeUInt32LE(first.at.start, 4); h.writeUInt32LE(first.id, 8);
        const rows = run.map(([name, k]) => { const n = Buffer.from(name), e = Buffer.alloc(8); e.writeUInt16LE(k.at.off, 0); e.writeInt16LE(k.id - first.id, 2); e.writeUInt16LE(k.dir ? 1 : k.link !== undefined ? 3 : 2, 4); e.writeUInt16LE(n.length - 1, 6); return Buffer.concat([e, n]); });
        const b = Buffer.concat([h, ...rows]); dirs.add(b); size += b.length;
      }
      if (size + 3 > 65535) throw new UserError('Слишком много файлов в одной папке движка');
      const b = Buffer.alloc(16);
      b.writeUInt32LE(from.start, 0); b.writeUInt32LE(2 + kids.filter(k => k[1].dir).length, 4); b.writeUInt16LE(size + 3, 8); b.writeUInt16LE(from.off, 10); b.writeUInt32LE(parent ? parent.id : count + 1, 12);
      node.at = inodes.where(); inodes.add(Buffer.concat([head(1, node), b]));
    } else if (node.link !== undefined) {
      const to = Buffer.from(node.link), b = Buffer.alloc(8); b.writeUInt32LE(1, 0); b.writeUInt32LE(to.length, 4);
      node.at = inodes.where(); inodes.add(Buffer.concat([head(3, node), b, to]));
    } else {
      const b = Buffer.alloc(16), sizes = []; b.writeUInt32LE(node.data.length ? pos : 0, 0); b.writeUInt32LE(NONE, 4); b.writeUInt32LE(node.data.length, 12);
      for (let o = 0; o < node.data.length; o += BLOCK) {
        const d = node.data.subarray(o, o + BLOCK), z = pack(d), s = Buffer.alloc(4);
        s.writeUInt32LE(z ? z.length : d.length | RAW); sizes.push(s); body.push(z || d); pos += (z || d).length;
      }
      if (pos > 0xf0000000) throw new UserError('Игра больше 4 ГБ, в AppImage она не поместится');
      node.at = inodes.where(); inodes.add(Buffer.concat([head(2, node), b, ...sizes]));
    }
  };
  put(root, null);
  const it = inodes.end(), dt = dirs.end(), sb = Buffer.alloc(96), idAt = pos + it.length + dt.length;
  const ids = Buffer.alloc(14); ids.writeUInt16LE(4 | 0x8000, 0); ids.writeUInt32LE(0, 2); ids.writeBigUInt64LE(BigInt(idAt), 6);   // один владелец: root
  const end = idAt + ids.length, big = (v, o) => sb.writeBigUInt64LE(v, o), no = 0xffffffffffffffffn;
  sb.writeUInt32LE(MAGIC, 0); sb.writeUInt32LE(count, 4); sb.writeUInt32LE(time, 8); sb.writeUInt32LE(BLOCK, 12); sb.writeUInt16LE(6, 20); sb.writeUInt16LE(17, 22);
  sb.writeUInt16LE(0x10 | 0x200, 24); sb.writeUInt16LE(1, 26); sb.writeUInt16LE(4, 28);       // без фрагментов и расширенных атрибутов; squashfs 4.0
  big(BigInt(root.at.start) * 65536n + BigInt(root.at.off), 32); big(BigInt(end), 40); big(BigInt(idAt + 6), 48); big(no, 56);
  big(BigInt(pos), 64); big(BigInt(pos + it.length), 72); big(no, 80); big(no, 88);
  return Buffer.concat([sb, ...body, it, dt, ids, Buffer.alloc((4096 - end % 4096) % 4096)]);
}
module.exports = { readSquash, writeSquash };
