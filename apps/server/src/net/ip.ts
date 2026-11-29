import { isIPv4, isIPv6 } from 'node:net';

type Cidr4 = readonly [string, number];

const BLOCKED_V4: readonly Cidr4[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inCidr4(n: number, [base, bits]: Cidr4): boolean {
  const b = v4ToInt(base);
  if (b === null) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(n / size) === Math.floor(b / size);
}

function isPublicV4Int(n: number): boolean {
  return !BLOCKED_V4.some((c) => inCidr4(n, c));
}

/** Converte IPv6 em 8 grupos de 16 bits; null se inválido (zona de escopo é recusada). */
function parseV6(ip: string): number[] | null {
  if (ip.includes('%')) return null;
  let text = ip;
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  let extra: number[] = [];
  if (tail.includes('.')) {
    const v4 = v4ToInt(tail);
    if (v4 === null) return null;
    extra = [Math.floor(v4 / 65536), v4 % 65536];
    text = text.slice(0, lastColon + 1) + '0:0';
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const toGroups = (s: string): number[] | null => {
    if (s === '') return [];
    const out: number[] = [];
    for (const g of s.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = toGroups(halves[0] ?? '');
  if (!head) return null;
  let groups: number[];
  if (halves.length === 2) {
    const rest = toGroups(halves[1] ?? '');
    if (!rest) return null;
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...new Array<number>(missing).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  if (extra.length === 2) {
    groups[6] = extra[0] ?? 0;
    groups[7] = extra[1] ?? 0;
  }
  return groups;
}

function v4FromGroups(hi: number, lo: number): number {
  return hi * 65536 + lo;
}

function isPublicV6(g: number[]): boolean {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g6 = 0, g7 = 0] = g;
  const firstFiveZero = a === 0 && b === 0 && c === 0 && d === 0 && e === 0;
  // ::, ::1, ::/96 (compatível com IPv4, obsoleto)
  if (firstFiveZero && f === 0) return false;
  // ::ffff:0:0/96 mapeado: vale a regra do IPv4 embutido
  if (firstFiveZero && f === 0xffff) return isPublicV4Int(v4FromGroups(g6, g7));
  // Somente unicast global 2000::/3
  if ((a & 0xe000) !== 0x2000) return false;
  // 2001::/23 (protocolos IETF, inclui Teredo 2001::/32) e documentação 2001:db8::/32
  if (a === 0x2001 && (b < 0x200 || b === 0xdb8)) return false;
  // 2002::/16 (6to4): valida o IPv4 embutido
  if (a === 0x2002) return isPublicV4Int(v4FromGroups(b, c));
  // 3fff::/20 documentação; 5f00::/16 SRv6
  if (a === 0x3fff && b < 0x1000) return false;
  return true;
}

/**
 * Verdadeiro somente para IP público roteável. Qualquer entrada inválida,
 * reservada, privada, de loopback, link-local, NAT64, Teredo etc. retorna falso.
 */
export function isPublicIp(ip: string): boolean {
  if (isIPv4(ip)) {
    const n = v4ToInt(ip);
    return n !== null && isPublicV4Int(n);
  }
  if (isIPv6(ip) || ip.includes(':')) {
    const g = parseV6(ip);
    // NAT64 64:ff9b::/96 e 64:ff9b:1::/48 não estão em 2000::/3: ficam bloqueados
    return g !== null && isPublicV6(g);
  }
  return false;
}
