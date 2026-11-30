/** Devolve a URL normalizada só se for http(s); caso contrário, null (nunca vira link). */
export function safeHttpUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m} min ${String(r).padStart(2, '0')} s` : `${r} s`;
}

export function phaseLabel(phase: string): string {
  if (phase === 'produto') return 'Entendendo o produto';
  if (phase === 'concluindo') return 'Concluindo';
  const m = /^rodada (\d+)$/.exec(phase);
  if (m) return `Rodada ${m[1]} de busca`;
  return phase;
}

const SOURCE_NAMES: Record<string, string> = {
  web: 'Web',
  github: 'GitHub',
  hackernews: 'Hacker News',
  stackexchange: 'Stack Exchange',
};
export const sourceName = (key: string): string => SOURCE_NAMES[key] ?? key;
