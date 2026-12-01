/**
 * Filtro barato em código ANTES do modelo (modo Ollama, onde cada chamada custa ~1 minuto).
 * Só ELIMINA candidatos: texto sem nenhum indício de pedido, dor ou busca por solução (PT/EN) não
 * gasta chamada de modelo e é descartado como `sem_sinal`. Nunca promove ninguém: o que passa
 * continua precisando de sinal avaliado, trecho confirmado na fonte e pontuação mínima.
 * A lista é propositalmente ampla (qualquer interrogação conta) para não perder pedidos reais.
 */
import { normalizeWord } from './keywords.js';

const REQUEST = /\b(preciso|precisamos|procuro|procurando|procuramos|quero|queremos|gostaria|alguem (conhece|sabe|usa|indica|recomenda)|indicacao|recomend\w*|sugest\w*|alternativa\w*|looking for|look for|need|needs|wanted?|is there|are there|anyone|anybody|any (tool|way|idea|suggestion|recommendation|alternative)|recommend\w*|suggest\w*|alternative\w*|how (do|can|should|to)|como (faco|fazer|posso|podemos))\b|\?/;
const PAIN = /\b(nao consigo|nao conseguimos|nao funciona|dificil|dificuldade|problema|cansad\w+|cansei|manual\w*|na mao|gambiarra|trabalhoso|demorad\w+|perco|perdendo|can'?t|cannot|unable|struggl\w+|stuck|annoying|tedious|painful|pain|tired of|sick of|frustrat\w+|workaround|by hand|trouble|issue with|problem with)\b/;

const CUES: readonly RegExp[] = [
  /\?/,
  // PT: pedido, busca, dor
  /\b(preciso|precisamos|precisando|procuro|procurando|procuramos|quero|queremos|gostaria|alguem (conhece|sabe|usa|indica|recomenda)|indicacao|indiquem|recomend\w*|sugest\w*|alternativa\w*|como (faco|fazer|posso|podemos|resolver|automatizar)|nao consigo|nao conseguimos|nao funciona|dificil|dificuldade|problema|cansad\w+|cansei|manual\w*|na mao|gambiarra|planilha|trabalhoso|demorad\w+|perco|perdendo|ajuda|socorro)\b/,
  // EN: request, search, pain
  /\b(looking for|look for|need|needs|needed|want|wish|is there|are there|anyone|anybody|any (tool|way|idea|suggestion|recommendation|alternative)|recommend\w*|suggest\w*|alternative\w*|how (do|can|should|to)|can'?t|cannot|unable|struggl\w+|stuck|annoying|tedious|painful|pain|tired of|sick of|frustrat\w+|workaround|manual\w*|by hand|spreadsheet|help|issue with|problem with|trouble)\b/,
];

/**
 * Trecho de apoio do sinal, escolhido em CÓDIGO e copiado literalmente do texto: a primeira frase
 * com indício de pedido ou dor (ou, na falta, a primeira frase com 10+ caracteres), até 300 caracteres.
 * O modelo só classifica; nunca escreve o trecho (modelo pequeno parafraseia e perde o sinal).
 */
export function evidenceSentence(text: string, min = 10, requireCue = false): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences = clean.match(/[^.!?]+[.!?]*/g)?.map((x) => x.trim()).filter((x) => x.length >= min) ?? [];
  const withCue = sentences.find((x) => hasNeedCue(x));
  // requireCue: sem frase com indício de pedido ou dor, NÃO há trecho (não cai na primeira frase qualquer)
  const pick = requireCue ? (withCue ?? '') : (withCue ?? sentences[0] ?? '');
  return pick.slice(0, 300).trim();
}

/** Tipo do sinal por código: pedido de solução = demanda; relato de dificuldade = dor; o resto = momento. */
export function signalKind(sentence: string): 'dor' | 'demanda' | 'momento' {
  const t = normalizeWord(sentence).replace(/\s+/g, ' ');
  if (REQUEST.test(t)) return 'demanda';
  if (PAIN.test(t)) return 'dor';
  return 'momento';
}

export function hasNeedCue(text: string): boolean {
  const t = normalizeWord(text).replace(/\s+/g, ' ');
  return CUES.some((re) => re.test(t));
}
