import { generateKeyPairSync, sign } from 'node:crypto';

export interface TestCert {
  key: string;
  cert: string;
}

// ---- codificador DER mínimo (suficiente para um certificado X.509 autoassinado sintético) ----
const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]): Buffer => tlv(0x30, ...p);
const set = (...p: Buffer[]): Buffer => tlv(0x31, ...p);
const int = (n: number): Buffer => tlv(0x02, Buffer.from([n]));
const oid = (dotted: string): Buffer => {
  const n = dotted.split('.').map(Number);
  const out: number[] = [(n[0] ?? 0) * 40 + (n[1] ?? 0)];
  for (const part of n.slice(2)) {
    const chunk: number[] = [part & 0x7f];
    for (let v = part >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
};
const utc = (d: Date): Buffer => {
  const p = (x: number): string => String(x).padStart(2, '0');
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, 'ascii'));
};
const pem = (label: string, der: Buffer): string =>
  `-----BEGIN ${label}-----\n${(der.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END ${label}-----\n`;

const HOSTS = [
  '*.example.test',
  'example.test',
  'api.github.com',
  'hn.algolia.com',
  'api.stackexchange.com',
  'api.anthropic.com',
];

/** Gera em memória um certificado autoassinado sintético (EC P-256), sem openssl. */
export function generateTestCert(): TestCert {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const sigAlg = seq(oid('1.2.840.10045.4.3.2')); // ecdsa-with-SHA256
  const name = seq(set(seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from('caca-lead-test')))));
  const san = seq(oid('2.5.29.17'), tlv(0x04, seq(...HOSTS.map((h) => tlv(0x82, Buffer.from(h, 'ascii'))))));
  const basic = seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), tlv(0x04, seq(tlv(0x01, Buffer.from([0xff])))));
  const now = Date.now();
  const tbs = seq(
    tlv(0xa0, int(2)),
    int(1),
    sigAlg,
    name,
    seq(utc(new Date(now - 86_400_000)), utc(new Date(now + 2 * 86_400_000))),
    name,
    spki,
    tlv(0xa3, seq(san, basic)),
  );
  const signature = sign('sha256', tbs, privateKey);
  const cert = seq(tbs, sigAlg, tlv(0x03, Buffer.concat([Buffer.from([0]), signature])));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: pem('CERTIFICATE', cert),
  };
}
