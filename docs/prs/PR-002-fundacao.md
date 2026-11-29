# PR-002 feat(fundacao): monorepo, contrato compartilhado, servidor seguro e cliente anti-SSRF

## 1. Branch e base
- Branch: feat/fundacao
- Base: development

## 2. O quê e por quê
Fase 1: fundação do projeto. Workspaces npm, TypeScript estrito, contrato compartilhado (Zod) para o front-end e o servidor, servidor Fastify local seguro por padrão (somente 127.0.0.1, sessão obrigatória, Host/Origin, CSP) e cliente HTTP único anti-SSRF, tudo antes da lógica de busca (fase 2).

## 3. Mudanças
- Raiz: `package.json` (workspaces, scripts build/typecheck/lint/test/start/dev/smoke/demo, engines node>=24), `tsconfig.base.json`, `eslint.config.js`, `vitest.config.ts`, `package-lock.json`; `apps/web/package.json` mínimo (`@caca-lead/web`, sem código).
- `packages/shared`: `LeadSchema`, `EXPORT_COLUMNS`, `SearchStatus`, `SearchProgress`, eventos SSE, `SearchLimits`, esquemas das rotas (todos `.strict()`). Documentado em `docs/API.md`.
- `apps/server`: `config.ts` (Zod, `.env` via `process.loadEnvFile`, sem padrão para as 3 obrigatórias, erro cita só o nome), `db.ts` (node:sqlite, migração, sessões por hash, supressão por HMAC, retenção), `security.ts` (Host/Origin, negar por padrão, CSP e cabeçalhos), `auth.ts` e `routes/auth.ts` (login em tempo constante, 5 falhas/15 min/IP, atraso fixo, cookie, logout), `routes/searches.ts` (esqueleto 501 com validação Zod; `POST /api/suppress` já funcional), `errors.ts`, `app.ts`, `main.ts`, `scripts/smoke.ts` e `demo.ts` (stubs, saem com 2), `net/ip.ts` e `net/safe-fetch.ts`.
- Docs: `docs/API.md`, `docs/SSRF.md`, `docs/SEGURANCA-NA.md`, `docs/DEPENDENCIAS.md`.

## 4. Como testar
```
npm ci --ignore-scripts
npm run typecheck && npm run lint && npm test
semgrep scan --config p/default --config .semgrep/ --error --metrics=off
gitleaks git --redact
```
Teste manual: `npm start` sem variáveis (deve sair com código 1 citando os nomes); com `.env` válido, abrir `http://127.0.0.1:8787/api/health`.

## 5. Comandos executados e saída resumida real
- `npm ci --ignore-scripts`: ok, `found 0 vulnerabilities`.
- `npm audit`: `found 0 vulnerabilities`.
- `npm run typecheck`: sem erros. `npm run lint`: sem avisos.
- `npm test`: `Test Files  6 passed (6)`, `Tests  199 passed (199)` (shared 9, ip 56, safe-fetch 56, config 11, db 9, app 58).
- `semgrep scan --config p/default --config .semgrep/ --error --metrics=off`: `Ran 254 rules on 57 files: 0 findings`.
- `gitleaks git --redact`: `12 commits scanned ... no leaks found`.
- `osv-scanner scan source -L package-lock.json`: `found 268 packages ... No issues found`.
- `npm run smoke`: imprime uso e sai com 2. `npx tsx apps/server/src/main.ts` sem variáveis: `Configuração inválida ... ANTHROPIC_API_KEY (ausente); APP_PASSWORD (ausente); SESSION_SECRET (ausente)`, exit 1.
- Cada commit passou pelo pre-commit (detect-private-key, gitleaks, semgrep). Sem `--no-verify`.

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização, negando por padrão: hook global exige sessão em toda `/api` (inclusive rotas inexistentes, SSE e export); perfil e dono do objeto = N/A (usuário único, `docs/SEGURANCA-NA.md`)
- [x] Esquema de entrada estrito (Zod `.strict()`) e DTO de saída (`{ok:true}`, `{error:{code,message}}`)
- [x] Consulta parametrizada (`prepare` com `?`); saída em JSON, sem HTML
- [x] Limite de requisições (300/min global; 5 falhas de login/15 min/IP) e de tamanho (corpo 64 KB; resposta externa 2 MB)
- [x] Erro falha fechado; log sem corpo, cookie, authorization nem query
- [x] Testes de permissão negada (401/403/429) e de entrada inválida (400/413/415)

## 7. Segurança e dados pessoais
- Superfícies novas: HTTP local em 127.0.0.1 e cliente de saída (`safe-fetch`). Nenhum dado pessoal real tocado; fixtures sintéticos. Supressão guarda só HMAC-SHA256 (chave `SESSION_SECRET`) do identificador normalizado; sessão guarda só SHA-256 do id.
- Dependências novas (motivo e licença em `docs/DEPENDENCIAS.md`): fastify, @fastify/cookie, @fastify/rate-limit, @fastify/static, zod, @anthropic-ai/sdk (só instalado), typescript, vitest, eslint, typescript-eslint, tsx, @types/node. Versões exatas; TypeScript fixado em 6.0.3 porque typescript-eslint 8.73 exige `<6.1.0` (a 7.x é mais nova que a faixa aceita).
- Segredos: nenhum no diff (`.env` nunca lido).
- Decisão de SSRF (destinos arbitrários, sem lista fixa para páginas): `docs/SSRF.md`.

## 8. Riscos e NÃO VERIFICADO
- Hosts que são IP (qualquer IP literal) são recusados por completo, não só os privados; decisão deliberada, documentada.
- `Secure` do cookie só é aplicado quando a requisição chega por HTTPS; o servidor local fala HTTP em 127.0.0.1, então o cookie sai sem `Secure` (coberto por teste da função de opções).
- `asFetch()` (para o SDK da Anthropic) lê a resposta inteira antes de devolvê-la: sem streaming. A integração com o SDK real não foi exercitada (sem chamada à API nesta fase): NÃO VERIFICADO. Passo: na fase 2, instanciar `new Anthropic({ fetch: client.asFetch() })` e fazer uma chamada real.
- `robots.txt`: 401/403 tratados como "não permitido" (mais conservador que o RFC 9309); `Crawl-delay` ignorado.
- TLS real contra hosts públicos: NÃO VERIFICADO (só servidor local de teste com certificado sintético gerado em memória).
- Retenção apaga por `created_at` da busca; rotina horária cobre só o processo em execução.
- Se `apps/web/dist` existir, é servido sem sessão (só arquivos estáticos públicos); a CSP exige o front sem scripts/estilos inline.
- Ambiente: o vitest falha no Git Bash quando o cwd tem a letra do drive em minúscula (`c:`); causa confirmada, documentada no README.

## 9. Parecer do revisor
REPROVADO v1. Achados e correções (commits separados):
- S-01 CRÍTICA (security.ts): negar-por-padrão usava a URL crua; `/%61pi/...` passava sem sessão. Corrigido (8e7fbc5): decisão pela rota casada (`routeOptions.url`) OU caminho decodificado (até 3x), com barras invertidas trocadas, `//` colapsado, `.`/`..` resolvidos e minúsculas; falha de decodificação = negar; rotas públicas só via `config.public` e URL crua idêntica; Cache-Control no-store pela mesma regra. Host/Origin usam cabeçalhos e o rate limit usa IP (sem dependência da URL crua). 16 testes novos (prefixos %61pi, ap%69, %2561pi, //api, /./api, /api/../api, /API, %2e, etc. em GET/POST/DELETE/SSE/export, com e sem web dist).
- S-02 MÉDIA: testes provam que `dial` recebe só o IP validado (porta 443) e DNS rebinding (público depois privado) (ca51bea).
- S-03 BAIXA: certificado de teste gerado em memória com node:crypto, sem openssl (79fcf01).
Nova revisão: (pendente)

## 10. Status
Em revisão (v2)

### Parecer v2 (revisor-seguranca, modelo opus)
APROVADO em f12ead8. S-01 (CRÍTICA, bypass de /api por caminho codificado), S-02 (MÉDIA) e S-03 (BAIXA) corrigidos; o revisor testou ~150 variantes de caminho por socket cru (todas negadas). Testes 199/199, typecheck, lint, semgrep, gitleaks, osv-scanner e npm audit limpos.
Status: Mergeado em development.
