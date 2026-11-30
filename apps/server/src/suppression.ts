import { domainToASCII } from 'node:url';

/**
 * Chaves de supressão. Um identificador informado pelo usuário (e-mail, URL de perfil ou de site,
 * @usuário, usuário puro ou domínio) vira uma ou mais chaves normalizadas; só o HMAC de cada chave
 * é gravado (ver Store). O pipeline gera as chaves de cada candidato com `candidateKeys` e confronta.
 *
 * Formas de chave:
 * - `usuario`                usuário puro, minúsculas, sem @ (mesmo formato antigo: compatível com linhas já gravadas)
 * - `pu:plataforma:usuario`  usuário em uma plataforma (hackernews, github, stackexchange)
 * - `email:a@b.c`            e-mail completo
 * - `domain:exemplo.com`     domínio de organização (cobre subdomínios na checagem)
 */

export type SuppressionPlatform = 'hackernews' | 'github' | 'stackexchange' | 'web';

/** Provedores públicos de e-mail: o domínio deles nunca é suprimido (só o endereço). */
const PUBLIC_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.com.br', 'ymail.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'zoho.com', 'mail.com',
  'yandex.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com', 'r7.com', 'outlook.com.br', 'hotmail.com.br',
]);

/** Redes, hospedagens e agregadores: o host não é "domínio de organização" (nunca vira chave de domínio). */
const PLATFORM_HOSTS = [
  'github.com', 'github.io', 'gitlab.com', 'bitbucket.org', 'linkedin.com', 'twitter.com', 'x.com', 'facebook.com', 'instagram.com',
  'tiktok.com', 'youtube.com', 'reddit.com', 'ycombinator.com', 'stackoverflow.com', 'stackexchange.com', 'serverfault.com',
  'superuser.com', 'askubuntu.com', 'medium.com', 'dev.to', 'substack.com', 'wordpress.com', 'blogspot.com', 'hashnode.dev',
  'hashnode.com', 'linktr.ee', 'bsky.app', 'threads.net', 'google.com', 'wikipedia.org',
];
const GITHUB_RESERVED = new Set(['orgs', 'users', 'sponsors', 'topics', 'features', 'marketplace', 'settings', 'search', 'explore', 'about', 'pricing', 'login', 'join', 'collections', 'trending', 'notifications', 'pulls', 'issues']);
const SE_HOSTS = ['stackoverflow.com', 'stackexchange.com', 'serverfault.com', 'superuser.com', 'askubuntu.com'];

const normUser = (s: string): string => s.normalize('NFKC').trim().toLowerCase().replace(/^@+/, '');
/** Host em minúsculas, sem `www.` e em ASCII (punycode), para unicode e xn-- caírem na mesma chave. */
const normHost = (h: string): string => {
  const t = h.normalize('NFKC').trim().toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return domainToASCII(t) || t;
};

/** Sufixos públicos de dois níveis (lista pequena e incompleta): nunca viram chave de domínio. */
const PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br', 'com.au', 'net.au', 'org.au', 'co.jp', 'co.nz',
  'co.za', 'com.mx', 'com.ar', 'com.co', 'co.in', 'com.pt', 'com.cn', 'com.tr', 'com.sg', 'co.kr', 'com.hk', 'com.tw',
]);

/** Gmail ignora pontos e +tag; googlemail.com é o mesmo serviço. Outros provedores: só minúsculas. */
function normEmail(raw: string): string {
  const e = raw.normalize('NFKC').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = normHost(e.slice(at + 1));
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    domain = 'gmail.com';
    local = (local.split('+')[0] ?? '').replace(/\./g, '');
  }
  return `${local}@${domain}`;
}
const slug = (s: string): string => normUser(s).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
const matchesHost = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);
const isPlatformHost = (host: string): boolean => PLATFORM_HOSTS.some((b) => matchesHost(host, b));
const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/.]+$/;
const DOMAIN_RE = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+$/u;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

export const isPublicMailDomain = (domain: string): boolean => PUBLIC_MAIL_DOMAINS.has(normHost(domain));

/**
 * Chave de domínio. Ao GRAVAR vale só o host informado (suprimir `blog.exemplo.com` não suprime `exemplo.com`).
 * Ao CONFRONTAR (`parents`), o host do candidato também testa os domínios-pai (`a.b.com` testa a.b.com e b.com;
 * nunca o TLD sozinho). Plataforma e provedor público de e-mail: nada.
 */
export function domainKeys(host: string, parents = false): string[] {
  const h = normHost(host);
  if (!h.includes('.') || isPlatformHost(h) || isPublicMailDomain(h) || PUBLIC_SUFFIXES.has(h)) return [];
  if (!parents) return [`domain:${h}`];
  const labels = h.split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) {
    const d = labels.slice(i).join('.');
    if (!PUBLIC_SUFFIXES.has(d)) out.push(`domain:${d}`);
  }
  return out;
}

function profileKeys(url: URL): string[] {
  const host = normHost(url.hostname);
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  const keys: string[] = [];
  const at = parts.find((p) => p.startsWith('@'));
  if (at && normUser(at)) keys.push(normUser(at));
  if (matchesHost(host, 'github.com')) {
    const first = parts[0] === 'orgs' || parts[0] === 'users' || parts[0] === 'sponsors' ? parts[1] : parts[0];
    if (first && !first.startsWith('@') && !GITHUB_RESERVED.has(normUser(first))) keys.push(`pu:github:${normUser(first)}`);
  } else if (host === 'news.ycombinator.com') {
    const id = url.searchParams.get('id');
    if (parts[0] === 'user' && id) keys.push(`pu:hackernews:${normUser(id)}`);
  } else if (SE_HOSTS.some((b) => matchesHost(host, b))) {
    const i = parts.indexOf('users');
    if (i >= 0 && parts[i + 2]) keys.push(`pu:stackexchange:${slug(parts[i + 2] as string)}`);
  } else if (isPlatformHost(host)) {
    const first = parts[0] === 'in' || parts[0] === 'u' || parts[0] === 'user' ? parts[1] : parts[0];
    if (first && !first.startsWith('@') && normUser(first)) keys.push(normUser(first));
  }
  return keys;
}

/** Chaves a gravar para um identificador informado pelo usuário. */
export function suppressionKeys(identifier: string): string[] {
  const raw = identifier.normalize('NFKC').trim();
  if (!raw) return [];
  const keys = new Set<string>();
  if (EMAIL_RE.test(raw) && !SCHEME_RE.test(raw)) {
    const email = normEmail(raw);
    keys.add(`email:${email}`);
    for (const k of domainKeys(email.slice(email.lastIndexOf('@') + 1))) keys.add(k);
    return [...keys];
  }
  const asUrl = SCHEME_RE.test(raw) ? raw : /^[^\s/@]+\.[^\s/@]+\/\S*$/.test(raw) ? `https://${raw}` : null;
  if (asUrl) {
    try {
      const url = new URL(asUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        for (const k of profileKeys(url)) keys.add(k);
        for (const k of domainKeys(url.hostname)) keys.add(k);
        return [...keys];
      }
    } catch {
      // cai para usuário puro
    }
  }
  const u = normUser(raw);
  if (!u) return [];
  keys.add(u);
  // "exemplo.com" vale como usuário e como domínio
  if (!raw.startsWith('@') && DOMAIN_RE.test(u)) for (const k of domainKeys(u)) keys.add(k);
  return [...keys];
}

export interface CandidateIdentity {
  platform: SuppressionPlatform;
  username: string;
  emails?: readonly string[] | undefined;
  /** Hosts do site declarado, da organização etc. */
  domains?: readonly (string | null | undefined)[] | undefined;
}

/** Chaves do candidato: se qualquer uma estiver suprimida, ele é excluído. */
export function candidateKeys(c: CandidateIdentity): string[] {
  const keys = new Set<string>();
  const u = normUser(c.username);
  if (u) {
    keys.add(u);
    keys.add(`pu:${c.platform}:${u}`);
    if (c.platform === 'stackexchange') keys.add(`pu:stackexchange:${slug(c.username)}`);
  }
  for (const e of c.emails ?? []) {
    const email = normEmail(e);
    if (!email.includes('@')) continue;
    keys.add(`email:${email}`);
    for (const k of domainKeys(email.slice(email.lastIndexOf('@') + 1), true)) keys.add(k);
  }
  for (const d of c.domains ?? []) {
    if (!d) continue;
    const h = normHost(d);
    keys.add(h); // formato antigo (domínio puro)
    for (const k of domainKeys(h, true)) keys.add(k);
  }
  return [...keys];
}

export interface SuppressionList {
  isSuppressedKey(key: string): boolean;
}

export const anySuppressed = (list: SuppressionList, keys: readonly string[]): boolean => keys.some((k) => list.isSuppressedKey(k));
