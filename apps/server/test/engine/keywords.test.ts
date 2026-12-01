import { describe, expect, it } from 'vitest';
import { keywordQuery, keywordsOf, topKeywords } from '../../src/engine/keywords.js';

describe('palavras-chave de consulta', () => {
  it('reduz frase longa a no máximo 4 palavras-chave, na ordem', () => {
    expect(keywordQuery('preciso de uma ferramenta para converter HTML em PDF com Python')).toBe('converter html pdf python');
    expect(keywordQuery('looking for a tool to generate PDF from HTML')).toBe('tool generate pdf html');
    expect(keywordsOf('html to pdf')).toEqual(['html', 'pdf']);
    expect(keywordQuery('alternative to html pdf tools python', 2)).toBe('tools python');
  });
  it('respeita o máximo, tira repetição e pontuação', () => {
    expect(keywordsOf('PDF, pdf; Pdf? invoice-export!', 3)).toEqual(['pdf', 'invoice-export']);
    expect(keywordsOf('um dois três quatro cinco seis', 2)).toHaveLength(2);
  });
  it('texto só com palavras funcionais ou vazio devolve vazio', () => {
    expect(keywordQuery('de a o para')).toBe('');
    expect(keywordQuery('')).toBe('');
  });
  it('topKeywords ignora genéricas e funcionais, por frequência', () => {
    const k = topKeywords(['ferramenta para relatórios financeiros', 'relatórios mensais de vendas', 'the tool for reports'], 3);
    expect(k[0]).toBe('relatórios');
    expect(k).not.toContain('ferramenta');
    expect(k).not.toContain('para');
  });
});
