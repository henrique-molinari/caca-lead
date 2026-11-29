/**
 * Contatos extraídos POR CÓDIGO, nunca pelo modelo.
 *
 * Fonte permitida: somente site da própria organização ou site profissional LIGADO AO LEAD POR
 * LINK EXPLÍCITO da fonte (campo de site do perfil público, link no post). Só https, só via
 * safe-fetch kind page (respeita robots). Dentro do site: a própria URL, /contact, /contato,
 * /about, /sobre (mesma origem). Em cada página: mailto:, tel: e JSON-LD (schema.org).
 *
 * Proibido (e sem caminho de código): deduzir e-mail (nome@domínio), cruzar por nome, base de
 * terceiros, e-mail/telefone do GitHub ou de commits (o tipo de entrada nem tem esse campo),
 * endereço residencial (endereço só vem de nó schema.org de organização/negócio; nunca de Person),
 * localização inferida (só a declarada). Texto solto da página NUNCA vira contato: um texto
 * hostil que mande "inventar contatos" não produz nada. Valores são preservados como texto;
 * a neutralização de fórmulas é feita na exportação.
 */
import type { ContactSource } from '@caca-lead/shared';
import { extractJsonLd, extractLinks, hostOf } from './text.js';
import type { HttpClient } from './types.js';

export interface SiteLink {
  url: string;
  origin: 'perfil' | 'post';
}

export interface ContactInput {
  kind: 'pessoa' | 'organizacao';
  /** Links explícitos vindos da própria fonte (perfil público ou post do lead). */
  siteLinks: readonly SiteLink[];
  /** Localização declarada publicamente no perfil. */
  declaredLocation?: string | undefined;
  /**
   * Domínio da organização do lead CONFIRMADO POR CÓDIGO pelo chamador. Links de origem 'post'
   * só valem se o host for este domínio (ou subdomínio); sem isso, link de post nunca é site do lead.
   */
  confirmedOrgDomain?: string | undefined;
  /** Identidade do lead, para aceitar nós schema.org Person que sejam ele mesmo. */
  leadIdentity?: { names: readonly string[]; profileUrls?: readonly string[] } | undefined;
}

export interface ContactResult {
  email: string;
  phone: string;
  address: string;
  location: string;
  contactSources: ContactSource[];
}

const MAX_SITES = 2;
const CONTACT_PATHS = ['/contact', '/contato', '/about', '/sobre'];

/** Redes, agregadores e hospedagens de código não são "site profissional" do lead. */
const NOT_PROFESSIONAL_HOSTS = [
  // código, redes e agregadores
  'github.com', 'gist.github.com', 'githubusercontent.com', 'gitlab.com', 'bitbucket.org', 'linkedin.com', 'twitter.com', 'x.com',
  'facebook.com', 'instagram.com', 'tiktok.com', 'youtube.com', 'reddit.com', 'news.ycombinator.com', 'ycombinator.com',
  'stackoverflow.com', 'stackexchange.com', 'wikipedia.org', 'google.com', 't.me', 'discord.com', 'bsky.app', 'threads.net',
  // perfis e bio-links
  'about.me', 'linktr.ee', 'bio.link', 'beacons.ai', 'carrd.co', 'read.cv', 'gravatar.com',
  // blogs e páginas pessoais em plataformas compartilhadas
  'medium.com', 'dev.to', 'substack.com', 'wordpress.com', 'blogspot.com', 'blogger.com', 'tumblr.com', 'hashnode.dev', 'hashnode.com',
  'github.io', 'gitlab.io', 'notion.site', 'wixsite.com', 'weebly.com', 'sites.google.com', 'ghost.io', 'bearblog.dev', 'mataroa.blog',
  'hackmd.io', 'codepen.io', 'replit.app', 'glitch.me',
];
const NOT_PROFESSIONAL_PREFIX = ['mastodon.', 'fosstodon.', 'hachyderm.', 'mstdn.', 'pixelfed.', 'misskey.'];

const ORG_TYPES = new Set([
  'organization', 'corporation', 'localbusiness', 'professionalservice', 'store', 'ngo', 'educationalorganization',
  'softwarecompany', 'onlinebusiness', 'onlinestore', 'medicalorganization', 'legalservice', 'financialservice', 'governmentorganization',
]);

const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

function isBlockedHost(host: string): boolean {
  return NOT_PROFESSIONAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) || NOT_PROFESSIONAL_PREFIX.some((p) => host.startsWith(p));
}

function clean(s: string, max: number): string {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, max);
}

function validEmail(raw: string): string | null {
  const e = clean(raw.replace(/^mailto:/i, '').split('?')[0] ?? '', 320);
  if (!EMAIL_RE.test(e)) return null;
  const lower = e.toLowerCase();
  const [local = '', domain = ''] = lower.split('@');
  if (/(^|[._+-])(no-?reply|do-?not-?reply|donotreply)([._+-]|$)/.test(local)) return null;
  if (domain === 'github.com' || domain.endsWith('.github.com') || domain.endsWith('noreply.github.com')) return null;
  return e;
}

function validPhone(raw: string): string | null {
  const p = clean(decodeURIComponentSafe(raw.replace(/^tel:/i, '')), 50);
  if (!/^\+?[0-9 ().-]{6,}$/.test(p)) return null;
  const digits = p.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? p : null;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

interface Found {
  email?: string;
  phone?: string;
  address?: string;
  locality?: string;
}

function typesOf(node: Record<string, unknown>): string[] {
  const t = node['@type'];
  const arr = Array.isArray(t) ? t : [t];
  return arr.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase());
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function addressText(a: unknown): { text: string; locality: string } {
  if (typeof a === 'string') return { text: clean(a, 500), locality: '' };
  if (a && typeof a === 'object') {
    const o = a as Record<string, unknown>;
    const country = typeof o['addressCountry'] === 'object' && o['addressCountry'] !== null ? str((o['addressCountry'] as Record<string, unknown>)['name']) : str(o['addressCountry']);
    const parts = [str(o['streetAddress']), str(o['addressLocality']), str(o['addressRegion']), str(o['postalCode']), country].map((p) => clean(p, 200)).filter(Boolean);
    const locality = [str(o['addressLocality']), str(o['addressRegion'])].map((p) => clean(p, 100)).filter(Boolean).join(', ');
    return { text: parts.join(', ').slice(0, 500), locality };
  }
  return { text: '', locality: '' };
}

type LeadIdentity = NonNullable<ContactInput['leadIdentity']>;

function normName(v: string): string {
  return v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** O nó Person é o próprio lead? (nome igual a um nome do lead ou sameAs/url igual a um perfil dele) */
function isLeadPerson(o: Record<string, unknown>, identity: LeadIdentity | undefined): boolean {
  if (!identity) return false;
  const names = new Set(identity.names.map(normName).filter(Boolean));
  if (typeof o['name'] === 'string' && names.has(normName(o['name']))) return true;
  const urls = new Set((identity.profileUrls ?? []).map((u) => u.trim().toLowerCase().replace(/\/$/, '')));
  const refs = [o['url'], ...(Array.isArray(o['sameAs']) ? o['sameAs'] : [o['sameAs']])];
  return refs.some((r) => typeof r === 'string' && urls.has(r.trim().toLowerCase().replace(/\/$/, '')));
}

function walk(node: unknown, out: Found, identity: LeadIdentity | undefined, depth = 0): void {
  if (depth > 6 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node.slice(0, 50)) walk(n, out, identity, depth + 1);
    return;
  }
  const o = node as Record<string, unknown>;
  const types = typesOf(o);
  const isOrg = types.some((t) => ORG_TYPES.has(t));
  const isPerson = types.includes('person');
  // Person que não é o lead (autor de artigo, equipe, depoimento...) é ignorado por inteiro.
  if (isPerson && !isLeadPerson(o, identity)) return;
  if (isOrg || isPerson || types.includes('contactpoint')) {
    const email = validEmail(str(o['email']));
    if (email && !out.email) out.email = email;
    const phone = validPhone(str(o['telephone']));
    if (phone && !out.phone) out.phone = phone;
  }
  if (isOrg && !isPerson) {
    const a = addressText(o['address']);
    if (a.text && !out.address) out.address = a.text;
    if (a.locality && !out.locality) out.locality = a.locality;
  }
  // `author`, `creator`, `member`, `employee` e afins NÃO são percorridos.
  for (const key of ['@graph', 'contactPoint', 'location', 'mainEntity', 'publisher', 'provider']) {
    if (key in o) walk(o[key], out, identity, depth + 1);
  }
}

function extractFromHtml(html: string, identity: LeadIdentity | undefined): Found {
  const found: Found = {};
  for (const link of extractLinks(html)) {
    if (/^mailto:/i.test(link.href) && !found.email) {
      const e = validEmail(link.href);
      if (e) found.email = e;
    } else if (/^tel:/i.test(link.href) && !found.phone) {
      const p = validPhone(link.href);
      if (p) found.phone = p;
    }
  }
  const merged: Found = {};
  for (const block of extractJsonLd(html)) walk(block, merged, identity);
  return {
    ...(found.email ?? merged.email ? { email: found.email ?? merged.email ?? '' } : {}),
    ...(found.phone ?? merged.phone ? { phone: found.phone ?? merged.phone ?? '' } : {}),
    ...(merged.address ? { address: merged.address } : {}),
    ...(merged.locality ? { locality: merged.locality } : {}),
  };
}

export async function extractContacts(input: ContactInput, deps: { http: HttpClient }): Promise<ContactResult> {
  const result: ContactResult = { email: '', phone: '', address: '', location: clean(input.declaredLocation ?? '', 200), contactSources: [] };
  let locality = '';
  const sites = new Set<string>();
  for (const link of input.siteLinks) {
    if (sites.size >= MAX_SITES) break;
    let u: URL;
    try {
      u = new URL(link.url);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.username || u.password) continue;
    const host = hostOf(link.url);
    if (!host || isBlockedHost(host)) continue;
    if (link.origin === 'post') {
      const d = input.confirmedOrgDomain?.toLowerCase().replace(/^www\./, '');
      if (!d || !(host === d || host.endsWith(`.${d}`))) continue;
    }
    sites.add(u.origin + (u.pathname === '' ? '/' : u.pathname) + u.search);
  }

  for (const site of sites) {
    const origin = new URL(site).origin;
    const host = hostOf(site) ?? '';
    const pages = [site, ...CONTACT_PATHS.map((p) => origin + p)];
    for (const url of [...new Set(pages)]) {
      if (result.email && result.phone && (result.address || input.kind !== 'organizacao')) break;
      let html: string;
      try {
        const r = await deps.http.fetch(url, { kind: 'page' });
        if (r.status < 200 || r.status >= 300) continue;
        if (hostOf(r.url) !== host) continue; // redirecionou para fora do site ligado à fonte
        html = r.text();
      } catch {
        continue;
      }
      const f = extractFromHtml(html, input.leadIdentity);
      const take = (field: 'email' | 'phone' | 'address', value: string | undefined): void => {
        if (value && !result[field]) {
          result[field] = value;
          result.contactSources.push({ field, url });
        }
      };
      take('email', f.email);
      take('phone', f.phone);
      // endereço só quando o lead é a organização (o site é dela); pessoa física: possível endereço residencial
      if (input.kind === 'organizacao') take('address', f.address);
      if (f.locality && !locality) locality = f.locality;
    }
  }
  if (!result.location && locality && input.kind === 'organizacao') result.location = clean(locality, 200);
  return result;
}
