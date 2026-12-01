/**
 * Palavras-chave para consultas de busca. As APIs de HN (Algolia), Stack Exchange e GitHub
 * exigem TODAS as palavras da consulta (AND): frases longas devolvem zero resultados. Por isso as
 * consultas viram 2 a 4 palavras-chave antes de ir à fonte, com redução progressiva se vier vazio.
 */

/** Palavras funcionais PT/EN (artigos, preposições, pronomes, auxiliares): nunca ajudam a achar nada. */
const FUNCTION_WORDS = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas por para pra com sem sob sobre entre ate ao aos aa e ou mas que se como quando onde ' +
    'eu me meu minha meus minhas nos nosso nossa voce voces ele ela eles elas isso isto esse essa este esta aquele aquela seu sua seus suas ' +
    'ser sou sao foi era estou esta estao ter tenho tem temos fazer faco faz ja nao sim mais muito muita tudo todo toda todos todas algum alguem alguma ' +
    'the and for with that this from your you are was were have has had not but can will our their they them its into over than then also ' +
    'of to in on at by an is it be as or if do does did how what when where who why which there here i me my we us he she his her'
  ).split(/\s+/),
);

/** Palavras genéricas demais para caracterizar um produto. */
const GENERIC_WORDS = new Set(
  (
    'ferramenta ferramentas produto produtos feito fazer mais muito simples facil rapido ' +
    'tool tools product products user users using used use based simple easy fast more most such open source library libraries ' +
    'install installation usage documentation docs example examples github gitlab license licence version versions requirements release releases changelog contributing contribute pip npm yarn http https www com org html5 support supports supported features feature project projects code'
  ).split(/\s+/),
);

export function normalizeWord(w: string): string {
  return w
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function words(text: string): string[] {
  return text
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

/** Todas as palavras-chave (sem funcionais nem repetição), na ordem em que aparecem. */
function allKeywords(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words(text)) {
    const n = normalizeWord(w);
    if (n.length < 2 || FUNCTION_WORDS.has(n) || seen.has(n)) continue;
    seen.add(n);
    out.push(w.toLowerCase());
  }
  return out;
}

/** Palavras-chave de um texto, na ordem em que aparecem (as PRIMEIRAS `max`). */
export function keywordsOf(text: string, max = 4): string[] {
  return allKeywords(text).slice(0, max);
}

/**
 * Consulta curta: as ÚLTIMAS `max` palavras-chave. Em frases de busca o assunto vem no fim
 * ("preciso de uma ferramenta para converter HTML em PDF" -> "converter html pdf"), enquanto o
 * começo costuma ser só a intenção ("preciso", "looking for").
 */
export function keywordQuery(text: string, max = 4): string {
  return allKeywords(text).slice(-max).join(' ');
}

/** Palavras mais frequentes dos textos (sem funcionais nem genéricas), desempate alfabético. */
export function topKeywords(texts: readonly string[], max: number): string[] {
  const freq = new Map<string, { w: string; n: number }>();
  for (const t of texts) {
    for (const w of words(t)) {
      const n = normalizeWord(w);
      if (n.length < 4 || FUNCTION_WORDS.has(n) || GENERIC_WORDS.has(n) || /^\d+$/.test(n)) continue;
      const cur = freq.get(n);
      if (cur) cur.n++;
      else freq.set(n, { w: w.toLowerCase(), n: 1 });
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1))
    .slice(0, max)
    .map(([, v]) => v.w);
}
