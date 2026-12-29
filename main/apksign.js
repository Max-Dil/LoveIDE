'use strict';
// Подпись .apk без Android SDK: схема v1 (для старых телефонов) и v2 (обязательна с Android 11).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), forge = require('node-forge');
const { DATA, UserError, writeAtomic } = require('./util');
const { writeZip } = require('./zip');
const KEYS = path.join(DATA, 'keys');

function signingKey() {
  const kp = path.join(KEYS, 'android-key.pem'), cp = path.join(KEYS, 'android-cert.pem');
  if (fs.existsSync(kp) !== fs.existsSync(cp)) throw new UserError(`В ${KEYS} осталась половина ключа подписи, верни второй файл из копии`);
  if (!fs.existsSync(kp)) {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const key = forge.pki.privateKeyFromPem(privateKey), c = forge.pki.createCertificate();
    c.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
    c.serialNumber = '01' + crypto.randomBytes(15).toString('hex');
    c.validity.notBefore = new Date(Date.now() - 864e5);
    c.validity.notAfter = new Date(Date.now() + 36500 * 864e5);
    const who = [{ name: 'commonName', value: 'LoveIDE' }];
    c.setSubject(who); c.setIssuer(who);
    c.sign(key, forge.md.sha256.create());
    writeAtomic(kp, privateKey, 0o600);
    writeAtomic(cp, forge.pki.certificateToPem(c));
  }
  const key = fs.readFileSync(kp, 'utf8'), cert = fs.readFileSync(cp, 'utf8');
  return { key, cert, der: new crypto.X509Certificate(cert).raw, pub: crypto.createPublicKey(cert).export({ type: 'spki', format: 'der' }) };
}

const b64 = d => crypto.createHash('sha256').update(d).digest('base64');
function section(name, digest) {
  let line = Buffer.from(`Name: ${name}`);
  const parts = [line.subarray(0, 70)];       // строки манифеста не длиннее 72 байт
  for (line = line.subarray(70); line.length; line = line.subarray(69)) parts.push(Buffer.from('\r\n '), line.subarray(0, 69));
  return Buffer.concat([...parts, Buffer.from(`\r\nSHA-256-Digest: ${digest}\r\n\r\n`)]);
}
function signV1(entries, k) {
  const head = Buffer.from('Manifest-Version: 1.0\r\nCreated-By: 1.0 (Android)\r\n\r\n');
  const secs = entries.map(e => [e.name, section(e.name, b64(e.data))]);
  const manifest = Buffer.concat([head, ...secs.map(s => s[1])]);
  const sf = Buffer.concat([Buffer.from(`Signature-Version: 1.0\r\nCreated-By: 1.0 (Android)\r\nSHA-256-Digest-Manifest: ${b64(manifest)}\r\nX-Android-APK-Signed: 2\r\n\r\n`),
    ...secs.map(([n, s]) => section(n, b64(s)))]);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(sf.toString('binary'));
  p7.addCertificate(k.cert);
  p7.addSigner({ key: forge.pki.privateKeyFromPem(k.key), certificate: forge.pki.certificateFromPem(k.cert), digestAlgorithm: forge.pki.oids.sha256 });
  p7.sign({ detached: true });
  const rsa = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
  return [{ name: 'META-INF/MANIFEST.MF', data: manifest }, { name: 'META-INF/CERT.SF', data: sf }, { name: 'META-INF/CERT.RSA', data: rsa }, ...entries];
}
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const lp = (...b) => { const d = Buffer.concat(b); return Buffer.concat([u32(d.length), d]); };
function signV2(d, k) {
  const eocd = d.length - 22, cd = d.readUInt32LE(eocd + 16), digests = [];
  for (const part of [d.subarray(0, cd), d.subarray(cd, eocd), d.subarray(eocd)])
    for (let o = 0; o < part.length; o += 1 << 20) {
      const c = part.subarray(o, o + (1 << 20));
      digests.push(crypto.createHash('sha256').update(Buffer.concat([Buffer.from([0xa5]), u32(c.length)])).update(c).digest());
    }
  const top = crypto.createHash('sha256').update(Buffer.concat([Buffer.from([0x5a]), u32(digests.length), ...digests])).digest();
  const algo = u32(0x0103);                    // RSA PKCS#1 v1.5 + SHA-256
  const signed = Buffer.concat([lp(lp(algo, lp(top))), lp(lp(k.der)), lp()]);
  const sig = crypto.sign('sha256', signed, k.key);
  const value = lp(lp(lp(signed), lp(lp(algo, lp(sig))), lp(k.pub)));
  const head = Buffer.alloc(12); head.writeBigUInt64LE(BigInt(4 + value.length)); head.writeUInt32LE(0x7109871a, 8);
  const pair = Buffer.concat([head, value]), size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(pair.length + 24));
  const block = Buffer.concat([size, pair, size, Buffer.from('APK Sig Block 42')]);
  const tail = Buffer.from(d.subarray(eocd)); tail.writeUInt32LE(cd + block.length, 16);
  return Buffer.concat([d.subarray(0, cd), block, d.subarray(cd, eocd), tail]);
}
function signApk(entries) {
  const k = signingKey();
  return signV2(writeZip(signV1(entries, k), { align: { so: 16384, other: 4 } }), k);
}
module.exports = { signApk, KEYS };
