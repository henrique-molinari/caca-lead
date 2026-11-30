import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadEnvFileIfExists } from '../src/config.js';

const valid = {
  ANTHROPIC_API_KEY: 'sk-ant-sintetica',
  APP_PASSWORD: 'p'.repeat(16),
  SESSION_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('aplica os padrões documentados', () => {
    const c = loadConfig(valid);
    expect(c.llmModel).toBe('claude-sonnet-5-5');
    expect(c.port).toBe(8787);
    expect(c.dataDir).toBe('data');
    expect(c.retentionDays).toBe(30);
    expect(c.limits).toEqual({ maxLeads: 200, maxWebSearches: 60, maxMinutes: 20, maxLlmCalls: 150, maxTokens: 1500000 });
    expect(c.minLeadsTarget).toBe(20);
    expect(c.searchConcurrency).toBe(4);
    expect(c.githubApiToken).toBeUndefined();
  });

  it('trata valor vazio (.env.example) como não definido', () => {
    const c = loadConfig({ ...valid, PORT: '', LLM_MODEL: '', GITHUB_API_TOKEN: '' });
    expect(c.port).toBe(8787);
    expect(c.llmModel).toBe('claude-sonnet-5-5');
  });

  it('lê valores opcionais', () => {
    const c = loadConfig({ ...valid, PORT: '9000', LIMIT_MAX_LEADS: '50', GITHUB_API_TOKEN: 'tok', RETENTION_DAYS: '7' });
    expect(c.port).toBe(9000);
    expect(c.limits.maxLeads).toBe(50);
    expect(c.githubApiToken).toBe('tok');
    expect(c.retentionDays).toBe(7);
  });

  for (const name of Object.keys(valid)) {
    it(`falha citando ${name} quando ausente, sem vazar valores`, () => {
      const env: Record<string, string | undefined> = { ...valid };
      delete env[name];
      const err = (() => {
        try {
          loadConfig(env);
        } catch (e) {
          return e;
        }
        return null;
      })();
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).message).toContain(name);
      for (const v of Object.values(valid)) expect((err as ConfigError).message).not.toContain(v);
    });
  }

  it('APP_PASSWORD exige no mínimo 15 caracteres (MM-AUTHN-02-1)', () => {
    expect(() => loadConfig({ ...valid, APP_PASSWORD: 'p'.repeat(14) })).toThrow(/APP_PASSWORD/);
    expect(loadConfig({ ...valid, APP_PASSWORD: 'p'.repeat(15) }).appPassword).toHaveLength(15);
  });

  it('rejeita APP_PASSWORD curta e SESSION_SECRET curto sem mostrar o valor', () => {
    const env = { ...valid, APP_PASSWORD: 'curta', SESSION_SECRET: 'segredo-curto-aqui' };
    expect(() => loadConfig(env)).toThrow(/APP_PASSWORD/);
    try {
      loadConfig(env);
    } catch (e) {
      expect((e as Error).message).toContain('SESSION_SECRET');
      expect((e as Error).message).not.toContain('curta');
      expect((e as Error).message).not.toContain('segredo-curto-aqui');
    }
  });

  it('rejeita número inválido', () => {
    expect(() => loadConfig({ ...valid, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...valid, LIMIT_MAX_LEADS: '-1' })).toThrow(/LIMIT_MAX_LEADS/);
  });

  it('loadEnvFileIfExists ignora arquivo inexistente', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-env-'));
    try {
      expect(loadEnvFileIfExists(join(dir, '.env'))).toBe(false);
      writeFileSync(join(dir, '.env'), 'CL_TESTE_ENV_SINTETICA=ok\n');
      expect(loadEnvFileIfExists(join(dir, '.env'))).toBe(true);
      expect(process.env['CL_TESTE_ENV_SINTETICA']).toBe('ok');
    } finally {
      delete process.env['CL_TESTE_ENV_SINTETICA'];
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('inicialização do processo', () => {
  const require = createRequire(import.meta.url);
  const tsxLoader = pathToFileURL(require.resolve('tsx')).href;
  const main = resolve(import.meta.dirname, '../src/main.ts');

  function run(env: Record<string, string>): { status: number | null; stderr: string; stdout: string } {
    const cwd = mkdtempSync(join(tmpdir(), 'cl-main-'));
    try {
      const r = spawnSync(process.execPath, ['--import', tsxLoader, main], {
        cwd,
        env: { PATH: process.env['PATH'] ?? '', SystemRoot: process.env['SystemRoot'] ?? '', ...env },
        encoding: 'utf8',
        timeout: 20000,
      });
      return { status: r.status, stderr: r.stderr, stdout: r.stdout };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }

  it('sai com código 1 e cita a variável quando falta APP_PASSWORD', () => {
    const r = run({ ANTHROPIC_API_KEY: 'sk-ant-sintetica', SESSION_SECRET: 'y'.repeat(40) });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('APP_PASSWORD');
    expect(r.stderr).not.toContain('sk-ant-sintetica');
    expect(r.stderr).not.toContain('y'.repeat(40));
  });

  it('sai com código 1 sem nenhuma variável', () => {
    const r = run({});
    expect(r.status).toBe(1);
    for (const n of ['ANTHROPIC_API_KEY', 'APP_PASSWORD', 'SESSION_SECRET']) expect(r.stderr).toContain(n);
  });
});
