import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoProviders } from '../src/demo/synthetic.js';
import { startApp, type TestApp } from './helpers/app.js';

let t: TestApp | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const TENTATIVA_ERRADA = 'senha-errada-sintetica-123';
const IDENT = 'pessoa.sintetica@empresa-sintetica.example.org';

function sink() {
  const lines: string[] = [];
  const stream = new Writable({ write: (c: Buffer, _e, cb) => (lines.push(c.toString()), cb()) });
  const events = (): string[] =>
    lines
      .flatMap((l) => l.split('\n'))
      .filter((l) => l.includes('"event"'))
      .map((l) => (JSON.parse(l) as { event: string }).event);
  return { lines, stream, events };
}

describe('eventos de segurança em log (MM-LOG-01-1)', () => {
  it('login_failed, login_locked, login_ok, logout: sem senha', async () => {
    const s = sink();
    t = await startApp({ logger: { level: 'info', stream: s.stream } });
    for (let i = 0; i < 5; i++) expect((await t.req('POST', '/api/login', { body: JSON.stringify({ password: TENTATIVA_ERRADA }) })).status).toBe(401);
    expect((await t.req('POST', '/api/login', { body: JSON.stringify({ password: TENTATIVA_ERRADA }) })).status).toBe(429);
    const ev = s.events();
    expect(ev.filter((e) => e === 'login_failed')).toHaveLength(5);
    expect(ev).toContain('login_locked');
    const cookie = await (async () => {
      const t2 = await startApp({ logger: { level: 'info', stream: s.stream } });
      const c = await t2.session();
      await t2.req('POST', '/api/logout', { cookie: c });
      await t2.close();
      return c;
    })();
    expect(s.events()).toEqual(expect.arrayContaining(['login_ok', 'logout']));
    const all = s.lines.join('');
    expect(all).not.toContain(TENTATIVA_ERRADA);
    expect(all).not.toContain(cookie.split('=')[1] ?? 'x');
  });

  it('export (formato), search_deleted e suppress_added, sem o identificador', async () => {
    const s = sink();
    t = await startApp({ providers: createDemoProviders(), demo: true, logger: { level: 'info', stream: s.stream }, engine: { sleep: () => Promise.resolve() } });
    const cookie = await t.session();
    const created = (await t.req('POST', '/api/searches', { cookie, body: JSON.stringify({ url: 'https://exemplo.invalid/produto' }) })).json() as { id: string };
    for (let i = 0; i < 200; i++) {
      const cur = (await t.req('GET', '/api/searches/current', { cookie })).json() as { status: string };
      if (cur.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect((await t.req('GET', `/api/searches/${created.id}/export.csv`, { cookie })).status).toBe(200);
    expect((await t.req('GET', `/api/searches/${created.id}/export.xlsx`, { cookie })).status).toBe(200);
    expect((await t.req('POST', '/api/suppress', { cookie, body: JSON.stringify({ identifier: IDENT }) })).status).toBe(200);
    expect((await t.req('DELETE', `/api/searches/${created.id}`, { cookie })).status).toBe(204);
    const records = s.lines.flatMap((l) => l.split('\n')).filter((l) => l.includes('"event"')).map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(records.filter((r) => r['event'] === 'export').map((r) => r['format']).sort()).toEqual(['csv', 'xlsx']);
    expect(records.map((r) => r['event'])).toEqual(expect.arrayContaining(['search_deleted', 'suppress_added']));
    const all = s.lines.join('');
    expect(all).not.toContain(IDENT);
    expect(all).not.toContain('pessoa.sintetica');
    expect(all).not.toContain('empresa-sintetica');
  });
});
