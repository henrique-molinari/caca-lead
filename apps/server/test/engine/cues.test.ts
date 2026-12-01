import { describe, expect, it } from 'vitest';
import { hasNeedCue } from '../../src/engine/cues.js';

describe('indícios de pedido ou dor (filtro barato antes do modelo)', () => {
  it('reconhece pedidos, dores e interrogações em PT e EN', () => {
    for (const t of [
      'Preciso automatizar os relatórios mensais da equipe',
      'Alguém conhece uma ferramenta para exportar faturas?',
      'Estamos cansados de montar tudo na mão toda sexta',
      'Looking for a tool to convert HTML to PDF',
      'We are tired of generating invoices by hand',
      'Is there any alternative to this library',
      'não consigo gerar o PDF com fontes personalizadas',
      'Any recommendations for report builders',
      'como faço para exportar isso',
    ]) expect(hasNeedCue(t), t).toBe(true);
  });
  it('descarta texto sem pedido, dor ou pergunta', () => {
    for (const t of [
      'Lançamos a versão 2.0 com suporte a novos formatos.',
      'Bump dependencies to the latest release available today',
      'Release notes for the new build and changelog entries',
      '',
    ]) expect(hasNeedCue(t), t).toBe(false);
  });
});
