import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { EXPORT_COLUMNS, type Lead } from '@caca-lead/shared';
import { leadsToCsv } from '../src/export/csv.js';
import { neutralizeCell } from '../src/export/neutralize.js';
import { leadsToXlsx } from '../src/export/xlsx.js';

const lead = (over: Partial<Lead> = {}): Lead => ({
  id: '8a1f3a52-8d3c-4f0e-9d7e-1b2c3d4e5f60',
  username: 'ana_ficticia',
  network: 'GitHub',
  postUrl: 'https://github.com/org-a/repo-a/issues/5',
  email: 'oi@studio.example.com',
  phone: '+55 11 4000-0000',
  address: 'Rua Exemplo, 100, São Paulo',
  location: 'São Paulo',
  score: 80,
  evidence: { quote: 'texto de evidência', url: 'https://github.com/org-a/repo-a/issues/5' },
  source: 'github',
  postDate: '2026-10-10',
  contactSources: [],
  ...over,
});

/** Leitor CSV RFC 4180 mínimo com separador ";" (para reabrir o arquivo gerado). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ';') {
      row.push(cur);
      cur = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
      i++;
    } else cur += ch;
  }
  if (cur !== '' || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

const unxml = (s: string): string => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');

/** Reabre o XLSX: devolve linhas de texto e os tipos de célula usados. */
function readXlsx(buf: Buffer): { rows: string[][]; types: Set<string>; hasFormula: boolean } {
  const files = unzipSync(new Uint8Array(buf));
  const sheetName = Object.keys(files).find((n) => /^xl\/worksheets\/sheet1\.xml$/.test(n));
  expect(sheetName).toBeDefined();
  const sheet = strFromU8(files[sheetName as string] as Uint8Array);
  const sharedRaw = files['xl/sharedStrings.xml'];
  const shared: string[] = [];
  if (sharedRaw) for (const m of strFromU8(sharedRaw).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(unxml([...(m[1] ?? '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const rows: string[][] = [];
  const types = new Set<string>();
  for (const r of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] ?? '';
      const t = /\bt="([^"]*)"/.exec(attrs)?.[1] ?? 'n';
      const col = (/\br="([A-Z]+)\d+"/.exec(attrs)?.[1] ?? 'A').charCodeAt(0) - 65;
      types.add(t);
      const body = c[2] ?? '';
      let v = '';
      if (t === 's') v = shared[Number(/<v>(\d+)<\/v>/.exec(body)?.[1])] ?? '';
      else if (t === 'inlineStr') v = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
      else v = unxml(/<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
      row[col] = v;
    }
    rows.push(Array.from(row, (x) => x ?? ''));
  }
  return { rows, types, hasFormula: /<f[ >]/.test(sheet) };
}

describe('neutralizeCell', () => {
  it.each(['=1+1', '+55 11 4000-0000', '-5', '@SUM(A1)', '\tx', '\rx', '\nx', '  =cmd', ' @x'])('prefixa apóstrofo em %j', (v) => {
    expect(neutralizeCell(v)).toBe(`'${v}`);
  });
  it.each(['', 'texto', 'a=b', 'https://example.com', 'São Paulo', "'já tem", '5+5'])('mantém %j', (v) => {
    expect(neutralizeCell(v)).toBe(v);
  });
});

describe('CSV', () => {
  it('BOM, separador ";", CRLF e cabeçalhos exatos; acentos preservados ao reabrir', () => {
    const csv = leadsToCsv([lead()]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.split('\r\n')[0]?.replace('﻿', '')).toBe('nome/username;rede social encontrada;post feito (link);email;telefone;endereço;localização');
    const rows = parseCsv(csv.slice(1));
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(rows[1]).toEqual(['ana_ficticia', 'GitHub', 'https://github.com/org-a/repo-a/issues/5', 'oi@studio.example.com', "'+55 11 4000-0000", 'Rua Exemplo, 100, São Paulo', 'São Paulo']);
    expect(rows).toHaveLength(2);
  });

  it('escapa aspas, ponto e vírgula e quebras de linha; reabre idêntico', () => {
    const l = lead({ username: 'a;"b"', address: 'linha 1\nlinha 2;"x"', location: ' com espaços ' });
    const rows = parseCsv(leadsToCsv([l]).slice(1));
    expect(rows[1]?.[0]).toBe('a;"b"');
    expect(rows[1]?.[5]).toBe('linha 1\nlinha 2;"x"');
    expect(rows[1]?.[6]).toBe(' com espaços ');
    expect(rows).toHaveLength(2);
  });

  it('neutraliza fórmulas e telefones com + ou - (legíveis com apóstrofo) em todas as colunas', () => {
    const l = lead({ username: '=HYPERLINK("http://example.org")', email: '@x', phone: '-5511', address: '+cmd|calc', location: '\t=1' });
    const row = parseCsv(leadsToCsv([l]).slice(1))[1] ?? [];
    expect(row[0]).toBe("'=HYPERLINK(\"http://example.org\")");
    expect(row[3]).toBe("'@x");
    expect(row[4]).toBe("'-5511");
    expect(row[5]).toBe("'+cmd|calc");
    expect(row[6]).toBe("'\t=1");
    for (const cell of row) expect(/^[=+\-@\t\r]/.test(cell)).toBe(false);
  });

  it('sem leads: só o cabeçalho', () => {
    expect(parseCsv(leadsToCsv([]).slice(1))).toEqual([[...EXPORT_COLUMNS]]);
  });
});

describe('XLSX', () => {
  it('reabre com os cabeçalhos exatos, acentos e tudo como texto (sem fórmula nem número)', async () => {
    const { rows, types, hasFormula } = readXlsx(await leadsToXlsx([lead(), lead({ username: 'bia_teste', phone: '', email: '' })]));
    expect(rows[0]).toEqual([...EXPORT_COLUMNS]);
    expect(rows[1]).toEqual(['ana_ficticia', 'GitHub', 'https://github.com/org-a/repo-a/issues/5', 'oi@studio.example.com', "'+55 11 4000-0000", 'Rua Exemplo, 100, São Paulo', 'São Paulo']);
    expect(rows[2]?.[0]).toBe('bia_teste');
    expect(rows).toHaveLength(3);
    expect([...types].every((t) => t === 's' || t === 'inlineStr' || t === 'str')).toBe(true);
    expect(hasFormula).toBe(false);
  });

  it('neutraliza fórmulas e números em texto; "123" continua texto', async () => {
    const l = lead({ username: '=1+1', email: '@a', phone: '-5511', address: '+x', location: '12345' });
    const { rows, types, hasFormula } = readXlsx(await leadsToXlsx([l]));
    expect(rows[1]).toEqual(["'=1+1", 'GitHub', 'https://github.com/org-a/repo-a/issues/5', "'@a", "'-5511", "'+x", '12345']);
    expect(types.has('n')).toBe(false);
    expect(hasFormula).toBe(false);
  });

  it('sem leads: só o cabeçalho', async () => {
    expect(readXlsx(await leadsToXlsx([])).rows).toEqual([[...EXPORT_COLUMNS]]);
  });
});
