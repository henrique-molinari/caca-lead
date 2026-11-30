import { describe, expect, it } from 'vitest';
import { Store, openDb } from '../src/db.js';
import { candidateKeys, suppressionKeys } from '../src/suppression.js';
import { screenCandidate } from '../src/engine/exclusions.js';

const owner = { logins: [], domains: [] };
const ok = { minor_suspected: false, sensitive_topic: false };

function fresh() {
  const db = openDb(':memory:');
  const store = new Store(db, 'segredo-de-teste-com-mais-de-32-caracteres-xx');
  const hit = (c: Parameters<typeof candidateKeys>[0]) => candidateKeys(c).some((k) => store.isSuppressedKey(k));
  return { db, store, hit };
}

describe('suppressionKeys', () => {
  it('e-mail: endereço em minúsculas e domínio da organização', () => {
    expect(suppressionKeys('Contato@Empresa.Example.com')).toEqual(['email:contato@empresa.example.com', 'domain:empresa.example.com']);
  });
  it('e-mail de provedor público: só o endereço, nunca o domínio', () => {
    expect(suppressionKeys('Pessoa@Gmail.com')).toEqual(['email:pessoa@gmail.com']);
    expect(suppressionKeys('x@outlook.com')).toEqual(['email:x@outlook.com']);
    expect(suppressionKeys('gmail.com').filter((k) => k.startsWith('domain:'))).toEqual([]);
  });
  it('URL de perfil: plataforma e usuário', () => {
    expect(suppressionKeys('https://github.com/Fulano-Dev')).toEqual(['pu:github:fulano-dev']);
    expect(suppressionKeys('github.com/Fulano-Dev/repo')).toEqual(['pu:github:fulano-dev']);
    expect(suppressionKeys('https://news.ycombinator.com/user?id=Ana_X')).toEqual(['pu:hackernews:ana_x']);
    expect(suppressionKeys('https://stackoverflow.com/users/123/Maria-Teste')).toEqual(['pu:stackexchange:maria-teste']);
    expect(suppressionKeys('https://medium.com/@escritora')).toEqual(['escritora']);
  });
  it('URL de site: domínio da organização', () => {
    expect(suppressionKeys('https://www.Empresa.example.org/sobre')).toEqual(['domain:empresa.example.org']);
  });
  it('@usuário, usuário puro e domínio puro', () => {
    expect(suppressionKeys('@Pessoa.Teste')).toEqual(['pessoa.teste']);
    expect(suppressionKeys('pessoa_x')).toEqual(['pessoa_x']);
    expect(suppressionKeys('empresa.example.org')).toEqual(['empresa.example.org', 'domain:empresa.example.org']);
    expect(suppressionKeys('   ')).toEqual([]);
  });
});

describe('supressão no pipeline (Store real, só HMAC)', () => {
  it('por e-mail: candidato com esse e-mail é excluído; outro e-mail do mesmo provedor público, não', () => {
    const { store, hit } = fresh();
    store.suppress('pessoa@gmail.com');
    expect(hit({ platform: 'github', username: 'u1', emails: ['Pessoa@gmail.com'] })).toBe(true);
    expect(hit({ platform: 'github', username: 'u1', emails: ['outra@gmail.com'] })).toBe(false);
  });
  it('por e-mail corporativo: o domínio (e subdomínios) também é suprimido, mas não o domínio-pai', () => {
    const { store, hit } = fresh();
    store.suppress('contato@empresa.example.org');
    expect(hit({ platform: 'web', username: 'u2', domains: ['www.empresa.example.org'] })).toBe(true);
    expect(hit({ platform: 'web', username: 'u2', domains: ['blog.empresa.example.org'] })).toBe(true);
    expect(hit({ platform: 'web', username: 'u2', emails: ['vendas@empresa.example.org'] })).toBe(true);
    expect(hit({ platform: 'web', username: 'u2', domains: ['example.org'] })).toBe(false);
  });
  it('por URL de perfil: só aquela plataforma', () => {
    const { store, hit } = fresh();
    store.suppress('https://github.com/Fulano-Dev');
    expect(hit({ platform: 'github', username: 'fulano-dev' })).toBe(true);
    expect(hit({ platform: 'hackernews', username: 'fulano-dev' })).toBe(false);
    store.suppress('https://stackoverflow.com/users/9/Maria-Teste');
    expect(hit({ platform: 'stackexchange', username: 'Maria Teste' })).toBe(true);
  });
  it('por @usuário: qualquer plataforma', () => {
    const { store, hit } = fresh();
    store.suppress('@Ana_Demo');
    expect(hit({ platform: 'hackernews', username: 'ana_demo' })).toBe(true);
    expect(hit({ platform: 'github', username: 'ANA_DEMO' })).toBe(true);
    expect(hit({ platform: 'github', username: 'outra' })).toBe(false);
  });
  it('por domínio: site declarado e organização', () => {
    const { store, hit } = fresh();
    store.suppress('https://empresa.example.net/x');
    expect(hit({ platform: 'github', username: 'u', domains: ['empresa.example.net'] })).toBe(true);
    store.suppress('Outra.Example.com');
    expect(hit({ platform: 'github', username: 'u', domains: ['www.outra.example.com'] })).toBe(true);
  });
  it('screenCandidate usa todas as formas e o banco não guarda nada em claro', () => {
    const { db, store } = fresh();
    for (const id of ['pessoa@gmail.com', 'https://github.com/zeca-dev', '@Ana_Demo', 'empresa.example.net']) store.suppress(id);
    const base = { flags: ok, platform: 'github' as const };
    const d = { owner, suppression: store };
    expect(screenCandidate({ ...base, username: 'x', emails: ['pessoa@gmail.com'] }, d)).toBe('suprimido');
    expect(screenCandidate({ ...base, username: 'zeca-dev' }, d)).toBe('suprimido');
    expect(screenCandidate({ ...base, username: 'ana_demo' }, d)).toBe('suprimido');
    expect(screenCandidate({ ...base, username: 'x', websiteUrl: 'https://empresa.example.net/' }, d)).toBe('suprimido');
    expect(screenCandidate({ ...base, username: 'limpo', emails: ['limpo@gmail.com'] }, d)).toBeNull();
    const dump = JSON.stringify(db.prepare('SELECT hash FROM suppression').all());
    for (const w of ['pessoa', 'gmail', 'zeca', 'ana_demo', 'empresa', 'example', 'github']) expect(dump).not.toContain(w);
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM suppression').get()?.['n'])).toBeGreaterThan(4);
  });
});
