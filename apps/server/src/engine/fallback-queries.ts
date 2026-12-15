/**
 * Consultas determinísticas de reserva (sem modelo). Usadas no modo Ollama quando o modelo local
 * devolve saída inválida repetidamente ao propor consultas.
 *
 * Só recombinam palavras que JÁ estão no perfil do produto (resumo, dores, sinais) em modelos de
 * frase PT/EN por ângulo. Não afirmam fato algum: são apenas textos de busca. Toda candidata
 * achada por elas passa pelas mesmas verificações em código das demais.
 */
import { keywordsOf, topKeywords } from './keywords.js';
import { ANGLES, type Angle, type ProductProfile, type ProposedQuery, type QueryFocus } from './llm.js';

/** Palavras de ângulo (ficam na frente; a consulta final tem 2 a 4 palavras-chave). */
const MODS: Record<Angle, { pt: string[]; en: string[] }> = {
  demanda: { pt: ['', 'ferramenta', 'recomendação'], en: ['', 'tool', 'recommendation'] },
  dor: { pt: ['manual', 'problema', 'demorado'], en: ['manual', 'problem', 'tedious'] },
  gambiarra: { pt: ['planilha', 'script', 'gambiarra'], en: ['spreadsheet', 'script', 'workaround'] },
  troca: { pt: ['alternativa', 'trocar'], en: ['alternative', 'replace'] },
  momento: { pt: ['começando', 'como começar'], en: ['getting started', 'how to start'] },
};

const PHRASE_WORDS = 2;

/** Frases a partir das palavras do ASSUNTO do produto (mais frequentes no texto dele): pares, depois palavras soltas. */
function topicPhrases(topic: readonly string[], focus: QueryFocus): string[] {
  const t = topic.slice(0, 10);
  const pairs = (from: number, to: number): string[] => {
    const out: string[] = [];
    for (let j = from + 1; j < to; j++) for (let i = from; i < j; i++) out.push(`${t[i]} ${t[j]}`);
    return out;
  };
  if (focus === 'sinonimos') return [...pairs(3, Math.min(t.length, 8)), ...pairs(0, 3)];
  if (focus === 'adjacente') return [...t.slice(0, 6), ...pairs(0, 3)];
  return [...pairs(0, Math.min(t.length, 4)), ...t.slice(0, 2)];
}

/** Frases-base (2 palavras-chave tiradas do próprio perfil) conforme a rodada. */
export function basePhrases(profile: ProductProfile, focus: QueryFocus, topic: readonly string[] = []): string[] {
  if (topic.length >= 2) return topicPhrases(topic, focus);
  const principal = [...profile.icpPrincipal.dores, ...profile.sinaisPositivos.values];
  let phrases: string[];
  if (focus === 'adjacente') phrases = (profile.icpAdjacente?.dores ?? profile.icpPrincipal.dores).map((p) => keywordsOf(p, PHRASE_WORDS).join(' '));
  else if (focus === 'sinonimos') {
    const k = topKeywords([profile.summary.value, ...principal, ...(profile.icpAdjacente?.dores ?? [])], 8);
    phrases = k.map((w, i) => (k[i + 1] ? `${w} ${k[i + 1]}` : w));
  } else phrases = principal.map((p) => keywordsOf(p, PHRASE_WORDS).join(' '));
  const seen = new Set<string>();
  return phrases.filter((p) => {
    if (p.length < 3 || seen.has(p)) return false;
    seen.add(p);
    return true;
  });
}

export function fallbackQueries(input: {
  profile: ProductProfile;
  count: number;
  angles?: readonly Angle[];
  focus?: QueryFocus;
  avoid?: readonly string[];
  /** Palavras do assunto do produto (tiradas do texto dele); com elas, as consultas usam pares delas. */
  topic?: readonly string[];
}): ProposedQuery[] {
  const angles = input.angles ?? ANGLES;
  const used = new Set((input.avoid ?? []).map((q) => q.trim().toLowerCase()));
  let phrases = basePhrases(input.profile, input.focus ?? 'principal', input.topic ?? []);
  if (phrases.length === 0) phrases = topKeywords([input.profile.summary.value], 4); // último recurso: palavras do resumo
  const out: ProposedQuery[] = [];
  const max = Math.max(0, Math.floor(input.count));
  // varre modificador a modificador, frase a frase, alternando ângulo e idioma: determinístico e sem repetir o já usado
  for (let t = 0; t < 3 && out.length < max; t++) {
    for (const phrase of phrases) {
      for (const angle of angles) {
        for (const language of ['pt', 'en'] as const) {
          const mod = MODS[angle][language][t];
          if (mod === undefined) continue;
          const text = `${mod} ${phrase}`.trim();
          const key = text.toLowerCase();
          if (text.length < 3 || text.length > 200 || used.has(key)) continue;
          used.add(key);
          out.push({ text, angle, language });
          if (out.length >= max) return out;
        }
      }
    }
  }
  return out;
}
