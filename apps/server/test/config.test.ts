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

describe('provedor de LLM (Ollama)', () => {
  const base = { APP_PASSWORD: 'p'.repeat(16), SESSION_SECRET: 'x'.repeat(32) };

  it('padrão continua anthropic, exige a chave e usa o modelo Claude', () => {
    const c = loadConfig(valid);
    expect(c.llmProvider).toBe('anthropic');
    expect(c.ollamaHost).toBe('http://127.0.0.1:11434');
    expect(() => loadConfig(base)).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('com ollama a chave da Anthropic deixa de ser obrigatória e o modelo padrão é local', () => {
    const c = loadConfig({ ...base, LLM_PROVIDER: 'ollama' });
    expect(c.llmProvider).toBe('ollama');
    expect(c.anthropicApiKey).toBeUndefined();
    expect(c.llmModel).toBe('qwen2.5:7b-instruct');
    expect(c.ollamaHost).toBe('http://127.0.0.1:11434');
    expect(loadConfig({ ...base, LLM_PROVIDER: 'ollama', LLM_MODEL: 'llama3.1:8b' }).llmModel).toBe('llama3.1:8b');
  });

  it('com ollama, APP_PASSWORD e SESSION_SECRET continuam obrigatórias', () => {
    expect(() => loadConfig({ LLM_PROVIDER: 'ollama', SESSION_SECRET: 'x'.repeat(32) })).toThrow(/APP_PASSWORD/);
    expect(() => loadConfig({ LLM_PROVIDER: 'ollama', APP_PASSWORD: 'p'.repeat(16) })).toThrow(/SESSION_SECRET/);
  });

  it('com ollama, os padrões de tempo, chamadas e concorrência são mais folgados e continuam configuráveis', () => {
    const c = loadConfig({ ...base, LLM_PROVIDER: 'ollama' });
    expect(c.limits.maxMinutes).toBe(60);
    expect(c.limits.maxLlmCalls).toBe(400);
    expect(c.searchConcurrency).toBe(2);
    const o = loadConfig({ ...base, LLM_PROVIDER: 'ollama', LIMIT_MAX_MINUTES: '10', LIMIT_MAX_LLM_CALLS: '50', SEARCH_CONCURRENCY: '1' });
    expect([o.limits.maxMinutes, o.limits.maxLlmCalls, o.searchConcurrency]).toEqual([10, 50, 1]);
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'ollama', LIMIT_MAX_MINUTES: '0' })).toThrow(/LIMIT_MAX_MINUTES/);
  });

  it('rejeita provedor desconhecido', () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: 'openai' })).toThrow(/LLM_PROVIDER/);
  });

  it('aceita só hosts loopback em OLLAMA_HOST (e normaliza)', () => {
    for (const h of ['http://127.0.0.1:11434', 'http://localhost:11434/', 'http://[::1]:11434', 'http://127.0.0.2:9999']) {
      expect(() => loadConfig({ ...base, LLM_PROVIDER: 'ollama', OLLAMA_HOST: h })).not.toThrow();
    }
    expect(loadConfig({ ...base, LLM_PROVIDER: 'ollama', OLLAMA_HOST: 'http://localhost:11434/' }).ollamaHost).toBe('http://127.0.0.1:11434');
  });

  it('recusa OLLAMA_HOST que não seja loopback, sem vazar o valor', () => {
    for (const h of ['http://192.168.0.10:11434', 'http://10.0.0.5:11434', 'http://ollama.exemplo.com:11434', 'https://127.0.0.1:11434', 'http://user:senha@127.0.0.1:11434', 'http://127.0.0.1:11434/api', 'http://0.0.0.0:11434', 'http://127.0.0.1.exemplo.com', 'http://[::ffff:10.0.0.1]:11434', 'nao-e-url']) {
      let msg = '';
      try {
        loadConfig({ ...base, LLM_PROVIDER: 'ollama', OLLAMA_HOST: h });
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg, h).toContain('OLLAMA_HOST');
      expect(msg).not.toContain('senha');
      expect(msg).not.toContain('192.168');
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

  it('com LLM_PROVIDER=ollama também sai com código 1 sem APP_PASSWORD (sem padrão)', () => {
    const r = run({ LLM_PROVIDER: 'ollama', SESSION_SECRET: 'y'.repeat(40) });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('APP_PASSWORD');
    expect(r.stderr).not.toContain('ANTHROPIC_API_KEY');
  });

  it('com OLLAMA_HOST fora do loopback sai com código 1', () => {
    const r = run({ LLM_PROVIDER: 'ollama', OLLAMA_HOST: 'http://192.168.0.9:11434', APP_PASSWORD: 'p'.repeat(16), SESSION_SECRET: 'y'.repeat(40) });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('OLLAMA_HOST');
  });

  it('sai com código 1 sem nenhuma variável', () => {
    const r = run({});
    expect(r.status).toBe(1);
    for (const n of ['ANTHROPIC_API_KEY', 'APP_PASSWORD', 'SESSION_SECRET']) expect(r.stderr).toContain(n);
  });
});
