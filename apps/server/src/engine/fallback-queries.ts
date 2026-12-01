/**
 * Consultas determinísticas de reserva (sem modelo). Usadas no modo Ollama quando o modelo local
 * devolve saída inválida repetidamente ao propor consultas.
 *
 * Só recombinam palavras que JÁ estão no perfil do produto (resumo, dores, sinais) em modelos de
 * frase PT/EN por ângulo. Não afirmam fato algum: são apenas textos de busca. Toda candidata
 * achada por elas passa pelas mesmas verificações em código das demais.
 */
import { ANGLES, type Angle, type ProductProfile, type ProposedQuery, type QueryFocus } from './llm.js';

const STOPWORDS = new Set(
  (
    'para como com sem uma uns umas dos das nos nas pelo pela pelos pelas que por mais muito tudo todo toda todos todas sobre entre quando onde ' +
    'este esta estes estas esse essa isso isto aquele aquela seus suas ser sao foi tem ter fazer feito ferramenta ferramentas produto produtos ' +
    'the and for with that this from your you are was were have has had not but can will our their they them its into over than then also more most ' +
    'such tool tools product products user users using used use based simple easy fast'
  ).split(/\s+/),
);

const TEMPLATES: Record<Angle, { pt: string[]; en: string[] }> = {
  demanda: { pt: ['preciso de uma ferramenta para {k}', 'alguém recomenda algo para {k}?'], en: ['looking for a tool to {k}', 'any recommendations for {k}?'] },
  dor: { pt: ['cansado de {k} manual', '{k} dá muito trabalho'], en: ['tired of manual {k}', '{k} is so painful'] },
  gambiarra: { pt: ['gambiarra de planilha para {k}', 'faço {k} na mão'], en: ['spreadsheet workaround for {k}', 'doing {k} by hand'] },
  troca: { pt: ['alternativa para {k}', 'trocar a ferramenta de {k}'], en: ['alternative to {k}', 'switching tools for {k}'] },
  momento: { pt: ['começando com {k}', 'como começar {k}'], en: ['getting started with {k}', 'how to start {k}'] },
};

function clean(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shorten(text: string, maxWords = 6): string {
  return clean(text).split(' ').slice(0, maxWords).join(' ');
}

function keywords(texts: readonly string[], max: number): string[] {
  const freq = new Map<string, number>();
  for (const t of texts) {
    for (const w of clean(t).split(' ')) {
      if (w.length < 4 || STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
      freq.set(w, (freq.get(w) ?? 0) + 1);
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([w]) => w);
}

/** Frases-base (palavras do próprio perfil) conforme a rodada. */
export function basePhrases(profile: ProductProfile, focus: QueryFocus): string[] {
  const principal = [...profile.icpPrincipal.dores, ...profile.sinaisPositivos.values];
  const all = [profile.summary.value, ...principal, ...(profile.icpAdjacente?.dores ?? [])];
  let phrases: string[];
  if (focus === 'adjacente') phrases = (profile.icpAdjacente?.dores ?? profile.icpPrincipal.dores).map((p) => shorten(p));
  else if (focus === 'sinonimos') {
    const k = keywords(all, 8);
    phrases = k.flatMap((w, i) => (k[i + 1] ? [`${w} ${k[i + 1]}`] : [w]));
  } else phrases = principal.map((p) => shorten(p));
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
}): ProposedQuery[] {
  const angles = input.angles ?? ANGLES;
  const used = new Set((input.avoid ?? []).map((q) => q.trim().toLowerCase()));
  let phrases = basePhrases(input.profile, input.focus ?? 'principal');
  if (phrases.length === 0) phrases = keywords([input.profile.summary.value], 4); // último recurso: palavras do resumo
  const out: ProposedQuery[] = [];
  const max = Math.max(0, Math.floor(input.count));
  // varre frase a frase, alternando ângulo, idioma e modelo: determinístico e sem repetir o já usado
  for (let t = 0; t < 2 && out.length < max; t++) {
    for (const phrase of phrases) {
      for (const angle of angles) {
        for (const language of ['pt', 'en'] as const) {
          const text = TEMPLATES[angle][language][t]?.replace('{k}', phrase) ?? '';
          const key = text.toLowerCase();
          if (!text || text.length > 200 || used.has(key)) continue;
          used.add(key);
          out.push({ text, angle, language });
          if (out.length >= max) return out;
        }
      }
    }
  }
  return out;
}
