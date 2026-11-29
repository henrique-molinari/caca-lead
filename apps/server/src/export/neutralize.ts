/**
 * Neutralização de injeção de fórmula (CSV/XLSX).
 *
 * Decisão: toda célula cujo primeiro caractere (ignorando espaços iniciais) seja `=`, `+`, `-` ou `@`,
 * ou que comece com tabulação, CR ou LF, recebe o prefixo apóstrofo (`'`), a convenção do Excel e do
 * Google Planilhas para "texto literal". Telefones como "+55 11 4000-0000" ficam "'+55 11 4000-0000":
 * legíveis, e nenhum leitor os interpreta como fórmula. É aplicada igualmente no CSV e no XLSX
 * (no XLSX as células também são gravadas como texto, nunca como número ou fórmula).
 */
const DANGEROUS_START = /^(?:[\t\r\n]|\s*[=+\-@])/;

export function neutralizeCell(value: string): string {
  return DANGEROUS_START.test(value) ? `'${value}` : value;
}
