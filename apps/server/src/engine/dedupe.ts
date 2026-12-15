/** Deduplicação por (plataforma, usuário normalizado) ou domínio da organização; mantém o maior score. */
import { normalizeIdentifier } from '../db.js';

export interface Dedupable {
  platform: string;
  username: string;
  score: number;
  orgDomain?: string | undefined;
}

export function dedupe<T extends Dedupable>(items: readonly T[]): { kept: T[]; discarded: { item: T; reason: 'duplicado' }[] } {
  const order = items.map((item, i) => ({ item, i }));
  // maior score primeiro; empate = ordem original
  order.sort((a, b) => b.item.score - a.item.score || a.i - b.i);
  const seen = new Set<string>();
  const keptIdx = new Set<number>();
  const discarded: { item: T; reason: 'duplicado' }[] = [];
  for (const { item, i } of order) {
    const keys = [`${item.platform}:${normalizeIdentifier(item.username)}`];
    if (item.orgDomain) keys.push(`domain:${item.orgDomain.toLowerCase().replace(/^www\./, '')}`);
    if (keys.some((k) => seen.has(k))) {
      discarded.push({ item, reason: 'duplicado' });
      continue;
    }
    for (const k of keys) seen.add(k);
    keptIdx.add(i);
  }
  return { kept: items.filter((_, i) => keptIdx.has(i)), discarded };
}
