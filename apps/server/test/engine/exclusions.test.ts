import { describe, expect, it } from 'vitest';
import { isBot, isProductOwner, screenCandidate, type ScreenInput } from '../../src/engine/exclusions.js';
import { dedupe } from '../../src/engine/dedupe.js';
import { Store, openDb } from '../../src/db.js';
import type { OwnerIdentity } from '../../src/engine/types.js';

const owner: OwnerIdentity = { logins: ['acme-labs', 'founder_ficticio'], domains: ['acme.example.com', 'example.org'] };
const none = { isSuppressedKey: () => false };
const ok = { minor_suspected: false, sensitive_topic: false };
const base: ScreenInput = { platform: 'github', username: 'usuaria_teste', flags: ok };

describe('robôs', () => {
  it.each([
    ['github', 'dependabot[bot]', undefined],
    ['github', 'renovate[bot]', undefined],
    ['github', 'github-actions', undefined],
    ['github', 'pessoa_comum', 'Bot'],
    ['github', 'codecov-commenter', undefined],
    ['stackexchange', 'Community', undefined],
    ['hackernews', 'algumbot[bot]', undefined],
  ] as const)('%s/%s é robô', (platform, username, accountType) => {
    expect(isBot(platform, username, accountType)).toBe(true);
  });

  it('usuário comum não é robô', () => {
    expect(isBot('github', 'usuaria_teste', 'User')).toBe(false);
    expect(isBot('hackernews', 'abbott', undefined)).toBe(false);
  });
});

describe('dono do produto', () => {
  it('login do dono/org é excluído (sem diferenciar caixa e @)', () => {
    expect(isProductOwner({ username: 'ACME-Labs' }, owner)).toBe(true);
    expect(isProductOwner({ username: '@founder_ficticio' }, owner)).toBe(true);
    expect(isProductOwner({ username: 'terceira' }, owner)).toBe(false);
  });

  it('site do autor igual ao domínio do produto (ou subdomínio) é excluído', () => {
    expect(isProductOwner({ username: 'x', websiteUrl: 'https://www.example.org/sobre' }, owner)).toBe(true);
    expect(isProductOwner({ username: 'x', websiteUrl: 'https://blog.acme.example.com' }, owner)).toBe(true);
    expect(isProductOwner({ username: 'x', websiteUrl: 'https://notexample.org' }, owner)).toBe(false);
  });
});

describe('screenCandidate', () => {
  it('passa um candidato normal', () => {
    expect(screenCandidate(base, { owner, suppression: none })).toBeNull();
  });

  it('descarta robô, dono, suprimido, menor e sensível com o motivo certo', () => {
    const d = { owner, suppression: none };
    expect(screenCandidate({ ...base, username: 'x[bot]' }, d)).toBe('robo');
    expect(screenCandidate({ ...base, username: 'acme-labs' }, d)).toBe('dono_do_produto');
    expect(screenCandidate({ ...base, flags: { ...ok, minor_suspected: true } }, d)).toBe('menor_ou_sensivel');
    expect(screenCandidate({ ...base, flags: { ...ok, sensitive_topic: true } }, d)).toBe('menor_ou_sensivel');
    expect(screenCandidate(base, { owner, suppression: { isSuppressedKey: (k) => k === 'usuaria_teste' } })).toBe('suprimido');
  });

  it('em dúvida, descarta: flags ausentes, malformadas ou com extras', () => {
    const d = { owner, suppression: none };
    expect(screenCandidate({ ...base, flags: undefined }, d)).toBe('menor_ou_sensivel');
    expect(screenCandidate({ ...base, flags: { minor_suspected: false } }, d)).toBe('menor_ou_sensivel');
    expect(screenCandidate({ ...base, flags: { minor_suspected: 'no', sensitive_topic: false } }, d)).toBe('menor_ou_sensivel');
    expect(screenCandidate({ ...base, flags: { ...ok, extra: 1 } }, d)).toBe('menor_ou_sensivel');
  });

  it('consulta a supressão também pelo domínio do site (sem gravar nada em claro)', () => {
    const seen: string[] = [];
    screenCandidate({ ...base, websiteUrl: 'https://empresa.example.net/x' }, { owner, suppression: { isSuppressedKey: (k) => (seen.push(k), false) } });
    expect(seen).toContain('empresa.example.net');
    expect(seen).toContain('domain:empresa.example.net');
    expect(seen).toContain('pu:github:usuaria_teste');
  });
});

describe('supressão com o Store real (HMAC)', () => {
  it('descarta suprimido e o banco guarda só o hash', () => {
    const db = openDb(':memory:');
    const store = new Store(db, 'segredo-de-teste-com-mais-de-32-caracteres-xx');
    store.suppress('@Usuaria_Teste');
    expect(screenCandidate(base, { owner, suppression: store })).toBe('suprimido');
    const rows = db.prepare('SELECT hash FROM suppression').all();
    expect(JSON.stringify(rows)).not.toContain('usuaria_teste');
    store.close();
  });
});

describe('dedupe', () => {
  const item = (platform: 'github' | 'hackernews', username: string, score: number, orgDomain?: string) => ({
    platform,
    username,
    score,
    ...(orgDomain ? { orgDomain } : {}),
  });

  it('mantém o de maior score por (plataforma, usuário normalizado)', () => {
    const { kept, discarded } = dedupe([item('github', 'Ana_T', 60), item('github', '@ana_t', 80), item('hackernews', 'ana_t', 55)]);
    expect(kept.map((k) => `${k.platform}:${k.score}`).sort()).toEqual(['github:80', 'hackernews:55']);
    expect(discarded).toHaveLength(1);
    expect(discarded[0]?.reason).toBe('duplicado');
  });

  it('deduplica por domínio da organização, mantendo o de maior score', () => {
    const { kept } = dedupe([
      item('github', 'a', 70, 'empresa.example.net'),
      item('hackernews', 'b', 90, 'empresa.example.net'),
      item('github', 'c', 50, 'outra.example.net'),
    ]);
    expect(kept.map((k) => k.username).sort()).toEqual(['b', 'c']);
  });

  it('empate mantém o primeiro (determinístico)', () => {
    const { kept } = dedupe([item('github', 'x', 60), item('github', 'X', 60)]);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.username).toBe('x');
  });
});
