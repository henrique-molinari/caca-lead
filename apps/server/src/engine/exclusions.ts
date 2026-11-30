/**
 * Exclusões decididas em CÓDIGO: robôs, dono do produto, lista de supressão, menores e temas
 * sensíveis. O LLM só sinaliza flags; quem descarta é este módulo, e em dúvida descarta.
 */
import { z } from 'zod';
import { normalizeIdentifier } from '../db.js';
import { anySuppressed, candidateKeys, type SuppressionList } from '../suppression.js';
import { hostOf } from './text.js';
import type { AuthorProfile, DiscardReason, OwnerIdentity, Platform } from './types.js';

const KNOWN_BOTS = new Set([
  'dependabot', 'renovate', 'renovate-bot', 'github-actions', 'github-actions[bot]', 'codecov', 'codecov-commenter',
  'snyk-bot', 'greenkeeper', 'stale', 'sonarcloud', 'netlify', 'vercel', 'coveralls', 'imgbot', 'allcontributors',
  'semantic-release-bot', 'copilot', 'community', 'automoderator',
]);

function normUser(u: string): string {
  return normalizeIdentifier(u);
}

export function isBot(_platform: Platform, username: string, accountType?: AuthorProfile['accountType']): boolean {
  if (accountType === 'Bot') return true;
  const u = normUser(username);
  if (u.endsWith('[bot]') || u.endsWith('-bot') || u.endsWith('_bot')) return true;
  return KNOWN_BOTS.has(u);
}

function domainMatches(host: string, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, '');
  return host === d || host.endsWith(`.${d}`);
}

export function isProductOwner(c: { username: string; websiteUrl?: string | undefined; orgDomain?: string | undefined }, owner: OwnerIdentity): boolean {
  const u = normUser(c.username);
  if (owner.logins.some((l) => normUser(l) === u)) return true;
  const hosts = [c.websiteUrl ? hostOf(c.websiteUrl) : null, c.orgDomain ? c.orgDomain.toLowerCase().replace(/^www\./, '') : null];
  return hosts.some((h) => h !== null && owner.domains.some((d) => domainMatches(h, d)));
}

/** Flags do LLM. Qualquer coisa diferente de dois booleanos `false` explícitos é tratada como positivo. */
export const SafetyFlagsSchema = z.object({ minor_suspected: z.boolean(), sensitive_topic: z.boolean() }).strict();
export type SafetyFlags = z.infer<typeof SafetyFlagsSchema>;

export type { SuppressionList };

export interface ScreenInput {
  platform: Platform;
  username: string;
  accountType?: AuthorProfile['accountType'] | undefined;
  websiteUrl?: string | undefined;
  orgDomain?: string | undefined;
  /** Para platform web: o host do post também é confrontado com a supressão. */
  postUrl?: string | undefined;
  emails?: readonly string[] | undefined;
  flags: unknown;
}

export interface ScreenDeps {
  owner: OwnerIdentity;
  suppression: SuppressionList;
}

/** Devolve o motivo do descarte ou null. Ordem: robô, dono, menor/sensível, suprimido. */
export function screenCandidate(c: ScreenInput, deps: ScreenDeps): DiscardReason | null {
  if (isBot(c.platform, c.username, c.accountType)) return 'robo';
  if (isProductOwner(c, deps.owner)) return 'dono_do_produto';
  const flags = SafetyFlagsSchema.safeParse(c.flags);
  if (!flags.success || flags.data.minor_suspected || flags.data.sensitive_topic) return 'menor_ou_sensivel';
  const keys = candidateKeys({
    platform: c.platform,
    username: c.username,
    emails: c.emails,
    domains: [c.websiteUrl ? hostOf(c.websiteUrl) : null, c.orgDomain, c.platform === 'web' && c.postUrl ? hostOf(c.postUrl) : null],
  });
  if (anySuppressed(deps.suppression, keys)) return 'suprimido';
  return null;
}
