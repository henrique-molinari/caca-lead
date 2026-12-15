# SECURITY-REPORT: Caça-Lead

Relatório no formato da seção 8.2 do guia `Mandatorio-Master-1-Desenvolvimento-e-GitHub.md` (MM-DEV). Este relatório **não** afirma que o sistema está seguro. Ele declara o que foi verificado, como, e o que resta.

## 1. Escopo

| Item | Valor |
|---|---|
| Repositório | `caca-lead/` (aplicação local: servidor Node/Fastify, front React/Vite, pacote `shared`) |
| Branch auditada | `docs/auditoria`, idêntica a `development` |
| Commit auditado | `7f238404d5dec4faba2eecac55322de5400801b2` |
| Data | 2026-11-29 |
| Modo | AUDITORIA (fases 1 a 6 da seção 2, mais testes dinâmicos locais da Fase 7 contra `npm run demo`) |
| Auditor | agente revisor (somente leitura do código; escreveu apenas este arquivo e `docs/auditoria/*.txt`) |
| Ambiente | Windows 11 nativo, Git Bash e PowerShell 5.1, Node v24.19.0, npm 11.17.0 |

Ficou de fora:
- Qualquer chamada real a Anthropic, GitHub, Hacker News ou Stack Exchange. `npm run smoke` não foi executado: não há `.env` com chaves nesta máquina.
- GitHub remoto. Não há `git remote`, então branch protection, secret scanning, CODEOWNERS efetivo, CI e CodeQL não rodaram no GitHub.
- OWASP ZAP baseline (não há homologação; a aplicação é só local) e leitores de tela ou navegadores reais além das capturas existentes.
- Revisão jurídica (LGPD).

## 2. Resumo

| Severidade | Abertos |
|---|---|
| CRÍTICA | 0 |
| ALTA | 1 (MM-SUP-05-2, aberto, prazo 2026-12-05) |
| MÉDIA | 2 (MM-IA-08-1, aberto para decisão do dono; MM-AGT-01-1, com exceção EXC-001) |
| BAIXA | 4 (MM-CRY-01-1 e MM-WEB-08-1, para decisão do dono; MM-SUP-06-1; MM-GIT-08-1) |
| Corrigidos na branch `fix/achados-auditoria` | 6 (MM-DATA-03-1 MÉDIA; MM-API-08-1, MM-AUTHN-03-1, MM-LOG-01-1, MM-IA-07-1, MM-AUTHN-02-1 BAIXA) |

Contagem inicial da auditoria: 0 críticas, 0 altas, 3 médias, 9 baixas (12 achados). Agora: 6 corrigidos e 6 abertos (2 médias, 4 baixas).

Nenhuma ferramenta mostrou achado: semgrep, gitleaks, osv-scanner, npm audit e zizmor deram 0. Pela seção 1.5, ausência de achado em ferramenta não é prova de segurança. Os achados vieram da revisão manual e de testes dinâmicos.

Veredito dos portões (seção 5):

| Portão | Veredito | Motivo |
|---|---|---|
| 0 · Ambiente do agente | **NÃO PASSA** (exceção EXC-001 até 2026-12-29) | Sem sandbox, Windows nativo sem WSL2. Projeto fora do OneDrive: ok. Credenciais temporárias e alerta de orçamento: NÃO VERIFICADO |
| 1 · Local | PASSA com ressalva | `.env` e `settings.local.json` no `.gitignore`; `.env.example` sem valores; `deny` em `.claude/settings.json`; regras no `CLAUDE.md`; semgrep 0. `/security-review` não foi executado como comando (esta auditoria manual o substitui) |
| 2 · Pré-commit | PASSA | Hook `pre-commit` instalado (`.git/hooks/pre-commit`); `gitleaks git` limpo em 80 commits; nenhuma mensagem com `--no-verify` ou `SKIP=`. Não dá para provar que nenhum commit pulou o hook |
| 3 · Pull request | **NÃO VERIFICADO** | Sem remoto: proteção da `main`, CI verde no GitHub e CODEOWNERS efetivo não verificáveis. Revisão de diff feita por PR em `docs/prs/`; testes passando |
| 4 · Homologação | NÃO SE APLICA / NÃO VERIFICADO | Não há homologação (aplicação local). Dados sintéticos: ok. Matriz de autorização testada: ok. ZAP: não rodado. Limite de gasto da chave de IA: NÃO VERIFICADO (ação humana) |
| 5 · Produção | NÃO SE APLICA | Não há deploy. Cookies `HttpOnly` e `SameSite=Strict` e CSP presentes; `Secure` ausente por ser HTTP em loopback (MM-WEB-08-1) |

## 3. Comandos executados e saídas reais

As saídas brutas ficam em `docs/auditoria/` (semgrep, gitleaks, osv, zizmor, triagem, cacar). Todas de 2026-11-29, no commit acima.

| Comando | Versão | Saída resumida real |
|---|---|---|
| `npm ci` | npm 11.17.0 (`ignore-scripts=true`, `min-release-age=7`) | concluído; "found 0 vulnerabilities" |
| `npm run build` | vite 8.3.8 | `dist/index.html` 0,39 kB, 1 CSS 3,98 kB, 1 JS 329,67 kB; "built in 176ms" |
| `npm run typecheck` | tsc (shared, server, web) | sem erros |
| `npm run lint` | eslint | sem erros nem avisos |
| `npm test` | vitest 5.1.1 | **21 arquivos, 581 testes passando** (auditoria); após as correções, na branch `fix/achados-auditoria`: **23 arquivos, 590 testes passando**; typecheck, lint e build limpos; semgrep 271 regras, 109 alvos, 0 achados; gitleaks sem vazamentos; osv-scanner e npm audit sem achados |
| `npm audit --omit=dev` / `npm audit` | npm 11.17.0 | 0 vulnerabilidades / 0 vulnerabilidades |
| `npm audit signatures` | npm 11.17.0 | "266 packages have verified registry signatures"; "113 packages have verified attestations" |
| `semgrep scan --config p/default --config p/secrets --config .semgrep --error --metrics=off` | 1.187.0 | 271 regras, 102 alvos, **0 achados**, exit 0 |
| `gitleaks git --redact .` | 8.30.1 | 80 commits, "no leaks found" |
| `gitleaks dir --redact .` | 8.30.1 | ~992 KB, "no leaks found" |
| `osv-scanner scan source -r .` | 2.7.1 | 326 pacotes em `package-lock.json`, "No issues found" |
| `zizmor --offline --min-severity medium .github/workflows/` | 1.33.1 | "No findings to report" (1 suprimido abaixo de medium) |
| `bash ../kit-seguranca/desenvolvimento/triagem.sh caca-lead` (de fora do repo) | kit MM-DEV | lista os arquivos de agente; `enableAllProjectMcpServers` (valor `false`); sem scripts de instalação, gatilho privilegiado, baixar-e-executar, Unicode oculto ou arquivo sensível |
| `bash ../kit-seguranca/desenvolvimento/cacar.sh caca-lead` (de fora do repo) | kit MM-DEV, rg | 17 candidatos; todos lidos e descartados (ver abaixo) |
| Teste de descarte físico (script descartável no scratchpad, dado sintético) | node:sqlite | marcador apagado continua no arquivo `.sqlite` após o checkpoint do WAL (MM-DATA-03-1) |

Triagem dos 17 candidatos do `cacar.sh` (todos lidos no código):
- SEC-01 (10): valores sintéticos de teste (`'sk-ant-sintetica'`, `'segredo-de-teste'`, `'tok-sintetico'`), o literal `'demo-sem-chave'` do modo demo (`apps/server/src/demo.ts:19`, sem uso de rede) e `ROBOTS_TOKEN = 'cacalead'` (nome do agente no robots). Falsos positivos.
- INJ-03 (1): `apps/server/src/db.ts:65`, `PRAGMA user_version = ${v + 1}`, com `v` inteiro do laço de migração. Falso positivo.
- WEB-01 (5): ocorrências em documentação, na instrução do agente de front e num teste que injeta `document.write` dentro de `<script>` para provar que é ignorado. Falsos positivos.
- CRY-02 (1): `docs/SSRF.md:22` descreve o teste com CA própria; nenhum `rejectUnauthorized: false` no código. Falso positivo.

Testes dinâmicos contra `npm run demo` (127.0.0.1:8799, dados fictícios; saída real resumida):

| Caso | Resultado |
|---|---|
| `GET /` | 200, CSP `default-src 'self'...`, `nosniff`, `no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy` |
| Sem sessão: `/api/searches/current`, `/api/session`, `/API/session`, `/api/%73ession`, `/api//session`, `/x/../api/session`, `/%2e%2e/api/session`, `/api/session/`, `.../events`, `.../export.csv`, `/api/health/` | todos 401 (só `/api/health` exato é 200) |
| `Host: evil.com` / `Host: 127.0.0.1` sem porta | 403 / 403 |
| POST com `Origin: http://evil.com`, `Origin: null`, ou sem Origin e sem `Sec-Fetch-Site` | 403, 403, 403 |
| Login com campo extra / corpo de 100 KB / `text/plain` | 400 / 413 / 400 |
| 7 logins errados seguidos | `401 401 401 401 401 429 429`; o login correto em seguida também dava 429 por 15 min (MM-AUTHN-03-1; depois da correção o bloqueio começa em 1 min e dobra até 15) |
| Cookie | `HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`; sem `Secure` (HTTP em loopback) |
| POST busca com `javascript:`, `http://127.0.0.1/`, `https://[::1]/` | 400, 400, 400 |
| SSE sem cookie / com cookie | 401 / eventos `progress` e `done` |
| id `..%2f..%2fetc` / uuid inexistente | 400 / 404 |
| Exportação CSV | BOM `efbbbf`, CRLF, `text/csv`, `attachment`, `no-store`; 0 células iniciando com `=`, `+`, `-` ou `@`; 4 neutralizadas com apóstrofo |
| Exportação XLSX | 0 fórmulas (`<f>`), só células `t="s"`, 0 strings perigosas, 4 com apóstrofo |
| `DELETE` sem Origin / com Origin / leads depois | 403 / 204 / 404 |
| Logout e reuso do cookie antigo | 200 / 401 |
| 310 `GET /api/health` em 1 minuto | 281 × 200, 29 × 429 (limite global de 300/min) |

## 4. Tabela de controles (seção 3, todos os IDs)

Legenda: C = CONFORME, NC = NÃO CONFORME, NA = NÃO SE APLICA, NV = NÃO VERIFICADO.

| ID | Estado | Evidência |
|---|---|---|
| AGT-01 | NC | Sem bloco `sandbox` em `.claude/settings.json` (Windows nativo). Exceção EXC-001 até 2026-12-29. Achado MM-AGT-01-1 |
| AGT-02 | C | `.claude/settings.json`: `deny` (.env, chaves, `rm -rf`, push forçado), `ask` (push, gh, curl, edição de `.claude/` e `.github/`), `disableBypassPermissionsMode` |
| AGT-03 | C | `.gitignore` (`.claude/settings.local.json`), hook `arquivos-proibidos` em `.pre-commit-config.yaml`; `git ls-files` não lista o arquivo |
| AGT-04 | C | Triagem listou `.claude/agents`, `.claude/skills` e `settings.json`, todos lidos; sem hooks; `CODEOWNERS` cobre `.claude/` (efetividade NV, sem remoto) |
| AGT-05 | C | `CLAUDE.md` trata conteúdo externo como dado; `enableAllProjectMcpServers: false`; sem MCP no repo |
| AGT-06 | C | Skills só locais (`.claude/skills/*`), lidas; nenhum `.mcp.json` nem plugin |
| AGT-07 | NC | Windows nativo sem WSL2. Projeto fora do OneDrive: ok. Parte de MM-AGT-01-1 |
| AGT-08 | C | `.npmrc` `ignore-scripts=true`; nenhum código de terceiro executado na auditoria além do lockfile |
| AGT-09 | NA | Sem `AGENTS.md`, `.cursor`, `.codex` ou similares (`git ls-files`) |
| AGT-10 | NV | Só nomes de variáveis listados: nenhuma chave de nuvem ou de API no ambiente (há apenas o token do próprio harness do agente). Perfis `~/.aws` e gcloud não inspecionados |
| SEC-01 | C | `gitleaks git` 80 commits sem vazamento; candidatos do `cacar` descartados (seção 3) |
| SEC-02 | C | `gitleaks dir` limpo; `.env*`, `*.pem` e `*.key` não versionados |
| SEC-03 | C | Sem imagem; logs com serializadores e redação (`apps/server/src/app.ts:53-61`); `apps/web/dist` sem segredos (grep) |
| SEC-04 | C | grep em `apps/web/dist`: nenhum `sk-ant`, `ANTHROPIC`, `SESSION_SECRET` ou `APP_PASSWORD`; a chave só aparece em `config.ts` (servidor) |
| SEC-05 | NV | Local: `.env` ignorado, segredo obrigatório sem padrão (`config.ts:18-20`). Teto de gasto da chave e cofre: ação humana |
| SEC-06 | NV | Histórico de chat e de terminal fora do alcance da auditoria |
| SEC-07 | NV | Chaves SSH da máquina não inspecionadas; sem remoto |
| GIT-01 | NV | Sem remoto |
| GIT-02 | NV | Sem remoto; `main` local só tem o commit inicial (`git log --first-parent main`) |
| GIT-03 | NV | Sem remoto |
| GIT-04 | NV | `.github/CODEOWNERS` existe e cobre `.claude/`, `.github/`, `.semgrep/` etc.; efetividade exige remoto e branch protection |
| GIT-05 | NV | Sem remoto |
| GIT-06 | NV | `SECURITY.md` presente; alertas do GitHub dependem de remoto |
| GIT-07 | NV | Sem remoto |
| GIT-08 | NC | Commits sem assinatura (`git log --show-signature`); merges locais sem CI remoto. Achado MM-GIT-08-1 |
| CI-01 | C | `.github/workflows/security.yml`: todas as `uses:` com SHA de 40 caracteres; zizmor 0 |
| CI-02 | C | `permissions: {}` no topo, `contents: read` por job (e `security-events: write` só no CodeQL) |
| CI-03 | C | Gatilhos `pull_request`, `push` em main e `schedule`; sem `pull_request_target` nem `workflow_run` |
| CI-04 | C | Nenhum `${{ github.event.* }}` em `run:`; `cacar` CI-04 vazio |
| CI-05 | C | Nenhum segredo usado; `persist-credentials: false` |
| CI-06 | C | Sem cache nem artefato compartilhado |
| CI-07 | NA | Apenas `ubuntu-24.04` hospedado |
| CI-08 | NA | Nenhum agente de IA no CI |
| CI-09 | NA | Sem deploy |
| CI-10 | NV | Workflow nunca executou (sem remoto); zizmor local limpo |
| SUP-01 | C | `npm ci` com `package-lock.json`; `save-exact=true` |
| SUP-02 | C | `.npmrc` `ignore-scripts=true`; triagem sem scripts de instalação |
| SUP-03 | C | `.npmrc` `min-release-age=7`; `dependabot.yml` com `cooldown: 7` |
| SUP-04 | C | Cada dependência com motivo em `docs/DEPENDENCIAS.md`; `npm audit signatures` verificado |
| SUP-05 | NC | osv-scanner e npm audit com 0 na auditoria; em 2026-12-01 o osv-scanner passou a apontar `cross-spawn` 7.0.6 (dev, via eslint). Achado MM-SUP-05-2 |
| SUP-06 | NC | `engines.node >=24`, mas o README não tem tabela de fim de suporte. Achado MM-SUP-06-1 |
| SUP-07 | C | Lockfile sem `react-server-dom-*` nem `next`; react 19.3.1 (versão corrigida) |
| SUP-08 | C | Front sem script de terceiro; CSP `script-src 'self'`; `index.html` sem inline |
| SUP-09 | C | Assinaturas e atestações do registro verificadas; triagem sem ofuscação |
| SUP-10 | C | CI baixa gitleaks e osv com `sha256sum -c`; sem `curl \| sh` no código |
| AUTHN-01 | C | `@fastify/cookie`, `node:crypto`; sem criptografia própria |
| AUTHN-02 | C | Senha de fator único com mínimo de 15 caracteres (`config.ts`, `config.test.ts`). CORRIGIDO (0d2bd47). Passo do dono: atualizar o comentário do `.env.example` |
| AUTHN-03 | C | Bloqueio progressivo por IP (1, 2, 4... teto 15 min) em `auth.ts`; teste `login-limiter.test.ts`. CORRIGIDO (e0f6cac). Risco residual de DoS local em `docs/SEGURANCA-NA.md` |
| AUTHN-04 | NA | Usuário único, escuta só em 127.0.0.1 (`app.ts:134-136`); justificativa em `docs/SEGURANCA-NA.md` |
| AUTHN-05 | NA | Sem cadastro nem recuperação (`docs/SEGURANCA-NA.md`) |
| AUTHN-06 | C | id de 32 bytes aleatórios, só SHA-256 gravado (`db.ts:117-141`), `HttpOnly`, `SameSite=Strict`, TTL de 8 h, logout invalida (teste dinâmico) |
| AUTHN-07 | NA | Sem JWT (grep) |
| AUTHN-08 | NA | Sem OAuth/OIDC |
| AUTHZ-01 | C | Hook global em `security.ts:86-93` com normalização de caminho; 11 variantes testadas dão 401 (seção 3); `app.test.ts:350` |
| AUTHZ-02 | NA | Usuário único (`docs/SEGURANCA-NA.md`); ids uuid validados (`SearchIdParamsSchema`) |
| AUTHZ-03 | C | Zod `.strict()` em toda entrada; campo extra dá 400 (teste dinâmico); saídas validadas por esquema |
| AUTHZ-04 | NA | Sem função administrativa |
| AUTHZ-05 | C | Sem multi-cliente; `Cache-Control: no-store` em `/api` (`security.ts:103`) |
| AUTHZ-06 | C | Testes de 401 em todas as rotas (`apps/server/test/e2e.test.ts`, "rotas de busca sem sessão") e prefixos codificados (`app.test.ts:350`) |
| INJ-01 | C | Só `prepare(...).run/get/all` com `?` (`searches-repo.ts`, `db.ts`); o `PRAGMA` usa inteiro do laço |
| INJ-02 | NA | Sem NoSQL nem ORM |
| INJ-03 | C | `child_process` só em teste e em `apps/web/scripts/capturas.mjs` (ferramenta de dev, argumentos em array, sem shell) |
| INJ-04 | C | `@fastify/static` com raiz fixa; teste `/..%2f..%2fpackage.json` (`app.test.ts:338`); ids uuid |
| INJ-05 | C | `export/neutralize.ts:10-13` em CSV e XLSX; XLSX só texto (seção 3); `content-disposition` com uuid validado; logs sem query |
| INJ-06 | C | Sem `eval` nem `new Function` (grep, semgrep) |
| INJ-07 | C | Só `JSON.parse` e validação Zod |
| INJ-08 | NA | Sem template no servidor |
| INJ-09 | NA | Sem leitura de XML (o XLSX é só escrito) |
| INJ-10 | C | Sem merge profundo; tokenizador HTML com regex linear e teste de crescimento linear (`verify.test.ts`, "desempenho e limites") |
| WEB-01 | C | Sem `dangerouslySetInnerHTML` ou innerHTML no `src`; `safeHttpUrl` + `rel="noopener noreferrer"` (`Results.tsx:11-14`); teste "texto malicioso é renderizado como texto" |
| WEB-02 | C | CSP em `security.ts:7-8`, sem `unsafe-inline`; build sem inline |
| WEB-03 | C | `security.ts:95-104`; confirmado com `curl -I` |
| WEB-04 | C | Nenhum cabeçalho CORS; Origin estranho dá 403 |
| WEB-05 | C | Origin ou `Sec-Fetch-Site` exigidos em métodos que alteram estado (`security.ts:69-81`), mais `SameSite=Strict` (teste dinâmico) |
| WEB-06 | C | `frame-ancestors 'none'`, `X-Frame-Options: DENY`; sem redirecionamento aberto |
| WEB-07 | C | Nada em `localStorage` (grep no front) |
| WEB-08 | NC | HTTP em 127.0.0.1, cookie sem `Secure` em http. Risco com mitigação (só loopback, Host e Origin, SameSite=Strict), dono: humano, sem exceção formal. Achado MM-WEB-08-1: ABERTO — PARA DECISÃO DO DONO |
| API-01 | C | Zod estrito em rotas, SSE, LLM e conectores (`packages/shared/src/schemas.ts`) |
| API-02 | C | `bodyLimit` 64 KB (`app.ts:37`), limite global 300/min (teste dinâmico), `LIMIT_*` por busca, `maxBodyBytes` de 2 MB no safe-fetch |
| API-03 | C | `net/safe-fetch.ts`: só https e porta 443, IP literal recusado, todos os IPs públicos (`ip.ts`), conexão no IP validado com SNI, revalidação a cada redirect, hosts de API fixos (`safe-fetch.ts:246`) |
| API-04 | NA | Sem webhooks |
| API-05 | C | Uma busca por vez com `start` síncrono e 409; teste "uma busca por vez" |
| API-06 | C | Limites de leads, chamadas, tokens, buscas web e minutos, com teto rígido testado (`llm.test.ts`, "teto rígido") |
| API-07 | C | `docs/API.md` lista as rotas; desconhecidas dão 404 ou 401 |
| API-08 | C | Corpo de redirect não é lido (`safe-fetch.ts`); teste com corpo infinito. CORRIGIDO (a66214e). SSE com reconexão limitada no front (`MAX_RECONNECTS = 5`) |
| FILE-01 | NA | A aplicação não recebe upload |
| FILE-02 | C | Exportações exigem sessão (teste dinâmico 401), `attachment`, `no-store` |
| FILE-03 | C | gzip e deflate com limite depois da descompressão; teste "zip bomb" em `safe-fetch.test.ts` |
| CRY-01 | NC | TLS em toda saída; SQLite sem criptografia em repouso. Risco com mitigação (disco cifrado, retenção, secure_delete), dono: humano, sem exceção formal. Achado MM-CRY-01-1: ABERTO — PARA DECISÃO DO DONO |
| CRY-02 | C | Nenhum `rejectUnauthorized: false`; `ca` só em teste (`safe-fetch.ts:77-78`) |
| CRY-03 | C | SHA-256 e HMAC-SHA256 (`db.ts:146`); sem MD5 nem SHA-1 |
| CRY-04 | C | `randomBytes` para sessão e delimitador; `timingSafeEqual` (`auth.ts:19-21`); sem `Math.random` em `src` |
| CRY-05 | NV | `SESSION_SECRET` (mínimo 32) no `.env` do usuário; rotação invalida a supressão (documentado em `docs/PRIVACIDADE.md`); gestão é humana |
| DATA-01 | C | Inventário e minimização em `docs/PRIVACIDADE.md`; contatos só profissionais; descartes guardados só como contagem |
| DATA-02 | C | Fixtures em `example.*` e `exemplo.invalid`; modo demo só com dados fictícios |
| DATA-03 | C | `secure_delete=ON` e `wal_checkpoint(TRUNCATE)` após apagar busca e na retenção; teste lê os bytes de `.sqlite` e `-wal`. CORRIGIDO (640055e). Exports ficam fora (documentado) |
| DB-01 | C | SQLite em arquivo local, sem porta de rede |
| DB-02 | NA | SQLite não tem usuários |
| DB-03 | NA | Sem multi-cliente nem Postgres |
| DB-04 | NV | Migrações versionadas (`db.ts`, `MIGRATIONS` com `user_version`); política de backup e restauração não definida (decisão do usuário) |
| DB-05 | NA | SQLite embarcado, sem conexões de rede |
| ERR-01 | C | `errors.ts:25-46`, nunca stack; mensagens fixas em português |
| ERR-02 | C | Negar por padrão; decodificação inválida conta como `/api` (`security.ts:27-28`); verificação descarta na dúvida |
| ERR-03 | C | `SourceError` e `LlmError` tipados; a busca segue com aviso (testes do orquestrador) |
| LOG-01 | C | Eventos de segurança estruturados sem dado pessoal; `security-log.test.ts`. CORRIGIDO (4635428) |
| LOG-02 | C | Serializadores sem corpo, cabeçalho ou query (`app.ts:53-61`); teste e2e confere ausência de nomes no log |
| LOG-03 | NV | Logs no stdout local; alertas de gasto dependem do console do provedor (ação humana) |
| CTR-01 | NA | Sem Dockerfile nem compose (`git ls-files`) |
| CTR-02 | NA | idem |
| CTR-03 | NA | idem |
| CTR-04 | NA | idem |
| CTR-05 | NA | Sem IaC |
| MOB-01 | NA | Sem app móvel ou desktop |
| MOB-02 | NA | idem |
| MOB-03 | NA | idem |
| MOB-04 | NA | idem |
| IA-01 | C | SDK só no servidor (`engine/llm.ts`, `providers.ts`); bundle sem chave; sem `dangerouslyAllowBrowser` |
| IA-02 | C | Delimitador aleatório por chamada (`llm.ts:120`); autor e trecho confirmados em código (`verify.ts:283`); contatos fora do modelo |
| IA-03 | C | Prompts sem segredo; contatos e hashes nunca enviados (`docs/PRIVACIDADE.md` §7, conferido no código) |
| IA-04 | C | Só a ferramenta `web_search` com `allowed_callers: ['direct']` (`llm.ts:339`); o modelo não executa nada |
| IA-05 | C | `@anthropic-ai/sdk` 1.12.0 fixado; sem modelos locais nem pickle |
| IA-06 | NA | Sem treino, RAG nem fine-tuning |
| IA-07 | C | Reserva em voo inclui a entrada estimada (caracteres/3); `llm.test.ts`. CORRIGIDO (6d3b3d5) |
| IA-08 | NC | Heurística de autoria em páginas web com lacunas residuais. Achado MM-IA-08-1: ABERTO — PARA DECISÃO DO DONO (sem exceção criada) |
| IA-09 | C | Prompt de sistema sem segredo nem regra que dependa de sigilo |
| IA-10 | NA | Sem vetores |
| IA-11 | C | Toda saída com Zod estrito (`llm.ts:262`, `llm.ts:380`); candidatos só com URL vinda de resultado real |
| IA-12 | NA | Sem agente autônomo com ferramentas além da busca |
| AIC-01 | C | Segredos obrigatórios sem padrão (`config.ts:18-20`); `cacar` AIC-01 vazio |
| AIC-02 | C | Nenhum `eslint-disable`, `nosemgrep`, `.skip` ou `.only` (git grep) |
| AIC-03 | C | Dependências existentes e assinadas (`npm audit signatures`); typecheck limpo |
| AIC-04 | C | Testes de mutação dos limites (revisão do PR-005) e PoCs das proteções de verificação registrados nos PRs |
| AIC-05 | C | Este relatório traz saídas reais; PRs com saída de comandos |

Total: 133 controles.

## 5. Achados detalhados (do mais grave ao menos grave)

```text
ID: MM-DATA-03-1          Severidade: MEDIA
Controle: DATA-03          CWE: 212   OWASP: A04:2025
Local: apps/server/src/db.ts:53 (WAL) e db.ts:168 (purgeOlderThan); searches-repo.ts (delete)
Estado: CONFORME (corrigido)
Cenario: o usuário apaga uma busca (ou a retenção apaga). O SQLite marca as páginas como livres, mas o conteúdo (nomes, trechos, contatos) continua legível no arquivo DATA_DIR/caca-lead.sqlite até ser sobrescrito. Qualquer cópia ou backup do arquivo leva o dado "apagado".
Evidencia: script descartável com dado sintético: após repo.delete e o fechamento do banco (checkpoint do WAL), o marcador continua no .sqlite ("main true, wal false").
Impacto: dado pessoal recuperável após exclusão ou pedido do titular (LGPD art. 18).
Correcao proposta: PRAGMA secure_delete = ON em openDb (arquivos) e PRAGMA wal_checkpoint(TRUNCATE) após delete e purge; opcional VACUUM periódico.
Teste de regressao: criar busca com marcador sintético, apagar, fechar, ler os bytes do .sqlite e do -wal e afirmar ausência do marcador.
Variantes procuradas: sessões e supressão (só hashes, impacto menor); exports ficam fora (documentado).
Prazo: 2026-12-29          Responsavel: backend
Situacao: CORRIGIDO (640055e). Evidência: `PRAGMA secure_delete=ON` em `openDb` e `wal_checkpoint(TRUNCATE)` após `repo.delete` e `purgeOlderThan`; `db.test.ts` ("descarte físico") lê os bytes de `.sqlite` e `-wal` e não acha o marcador sintético (o teste falhava antes da correção)
```

```text
ID: MM-IA-08-1            Severidade: MEDIA
Controle: IA-08 (invariante "nada inventado")   CWE: 345   OWASP: A04:2025
Local: apps/server/src/engine/verify.ts:198 (authorOfQuote, documentContainer, cleanInside)
Estado: NAO CONFORME (risco residual conhecido)
Cenario: página web com um único <article> e meta author "A", contendo um comentário de B sem nenhuma marcação (sem classe, sem nome em tag reconhecida). A verificação atribui o trecho de B ao autor A. Variantes já fechadas: seções de comentário com classe, article aninhado, itemtype Comment, cite, h2-h6, links de perfil, span.nick, img alt, dl. Riscos residuais registrados em docs/FONTES.md (CSS externo).
Evidencia: PoCs das revisões do PR-003 e do PR-006 (variantes fechadas); a lacuna residual é estrutural (HTML sem semântica).
Impacto: lead atribuído à pessoa errada (dado incorreto sobre terceiro).
Correcao proposta: registrar como exceção com dono e validade em SECURITY-EXCEPTIONS.md; considerar exigir itemprop=articleBody ou autor no mesmo bloco para a plataforma web.
Teste de regressao: verify.test.ts (bloco "documento: autoria", PoCs incorporadas).
Variantes procuradas: sim, ver revisões do PR-003 v1-v4 e PR-006 v1-v2.
Prazo: 2026-12-29          Responsavel: backend
Situacao: ABERTO — PARA DECISÃO DO DONO. Nenhuma exceção foi criada (não autorizada) e não há nova correção em andamento. Opções: (a) aceitar com exceção formal registrada pelo dono em SECURITY-EXCEPTIONS.md (dono e validade); (b) desabilitar leads de fonte `web` vindos de páginas sem autor estruturado (itemprop, JSON-LD ou meta author com autor único e trecho no mesmo bloco); (c) manter como está e conferir manualmente uma amostra dos leads `web` antes de usar. Risco mantido em `docs/FONTES.md`
```

```text
ID: MM-AGT-01-1           Severidade: MEDIA
Controle: AGT-01, AGT-07   CWE: 653   OWASP: -
Local: .claude/settings.json (sem bloco sandbox); ambiente Windows nativo
Estado: NAO CONFORME, coberto pela EXCECAO EXC-001 (validade 2026-12-29)
Cenario: injeção de prompt em conteúdo lido pelo agente poderia levar a comando fora de sandbox.
Evidencia: SECURITY-EXCEPTIONS.md (EXC-001); settings.json só com deny e ask.
Impacto: limitado pelo deny e ask e pela ausência de credenciais reais.
Correcao proposta: migrar o trabalho para WSL2 com sandbox e failIfUnavailable (ação humana).
Teste de regressao: settings.json com sandbox ativo; claude /doctor no WSL2.
Variantes procuradas: n/a.   Prazo: 2026-12-29   Responsavel: humano
Situacao: EXCECAO (2026-12-29)
```

```text
ID: MM-API-08-1           Severidade: BAIXA
Controle: API-08 / API-02  CWE: 400   OWASP: A06:2025
Local: apps/server/src/net/safe-fetch.ts:383 (res.resume() em resposta de redirect)
Estado: CONFORME (corrigido)
Cenario: um site hostil responde 302 com corpo infinito; o cliente consome até o tempo total (30 s) sem limite de bytes, prendendo uma vaga de concorrência.
Evidencia: leitura do código (o limite maxBytes só vale no ramo sem redirect).
Impacto: lentidão da busca; sem vazamento.
Correcao proposta: no redirect, destruir a resposta (res.destroy()) em vez de resume, ou aplicar o mesmo contador de bytes.
Teste de regressao: safe-fetch.test.ts com redirect de corpo grande deve resolver em < 1 s.
Variantes procuradas: robots.txt usa o mesmo laço (mesma correção).   Prazo: próxima janela
Situacao: CORRIGIDO (a66214e). Evidência: corpo de redirect não é lido: a resposta e a conexão são destruídas; `safe-fetch.test.ts` com corpo infinito resolve o destino em menos de 2 s e a conexão fecha
```

```text
ID: MM-AUTHN-03-1         Severidade: BAIXA
Controle: AUTHN-03         CWE: 645   OWASP: A07:2025
Local: apps/server/src/routes/auth.ts (LoginLimiter 5/15 min por IP)
Estado: CONFORME (corrigido)
Cenario: como tudo vem de 127.0.0.1, qualquer processo local (ou página que consiga postar com Origin válido) erra a senha 5 vezes e bloqueia o dono por 15 minutos.
Evidencia: teste dinâmico "401 x5, 429 x2" e depois login correto com 429.
Impacto: negação de serviço local.
Correcao proposta: atraso progressivo em vez de bloqueio rígido, ou desbloqueio por reinício documentado.
Teste de regressao: teste do limitador com login correto após falhas.
Prazo: próxima janela   Situacao: CORRIGIDO (e0f6cac). Evidência: bloqueio progressivo (1, 2, 4, 8, teto 15 min), rejeição mantida durante o bloqueio, login correto zera; `login-limiter.test.ts`; risco residual (processo local malicioso) documentado em `docs/SEGURANCA-NA.md`
```

```text
ID: MM-LOG-01-1           Severidade: BAIXA
Controle: LOG-01           CWE: 778   OWASP: A09:2025
Local: apps/server/src/routes/auth.ts, routes/searches.ts
Estado: CONFORME (corrigido)
Cenario: falhas de login, bloqueio, exportação, exclusão e supressão não geram evento de segurança; não há trilha para investigar abuso.
Correcao proposta: app.log.info com código do evento, rota e horário, sem dado pessoal (nunca o identificador suprimido nem a senha).
Teste de regressao: teste que dispara cada evento e encontra a linha no log, sem PII.
Prazo: próxima janela   Situacao: CORRIGIDO (4635428). Evidência: eventos `login_failed`, `login_locked`, `login_ok`, `logout`, `export` (formato), `search_deleted`, `suppress_added`; `security-log.test.ts` confirma ausência de senha, cookie e identificador
```

```text
ID: MM-IA-07-1            Severidade: BAIXA
Controle: IA-07            CWE: 770   OWASP: LLM10
Local: apps/server/src/engine/llm.ts:238 (#reservedTokens só com max_tokens)
Estado: CONFORME (corrigido)
Cenario: com chamadas simultâneas, os tokens de ENTRADA em voo não são reservados; o teto de tokens pode ser ultrapassado em até SEARCH_CONCURRENCY entradas.
Correcao proposta: estimar e reservar também a entrada (tamanho do prompt / 3) ou usar a contagem de tokens da API.
Teste de regressao: llm.test.ts com entrada grande e limite apertado.
Prazo: próxima janela   Situacao: CORRIGIDO (6d3b3d5). Evidência: reserva em voo = `max_tokens` + entrada estimada (caracteres/3); `llm.test.ts` (o teste falhava antes da correção)
```

```text
ID: MM-AUTHN-02-1         Severidade: BAIXA
Controle: AUTHN-02         CWE: 521   OWASP: A07:2025
Local: apps/server/src/config.ts:19 (APP_PASSWORD min 12)
Cenario: senha de fator único curta. NIST 800-63B-4 pede no mínimo 15 caracteres.
Correcao proposta: min(15) e teste em config.test.ts.   Situacao: CORRIGIDO (0d2bd47). Evidência: `APP_PASSWORD` com `min(15)`; `config.test.ts` (14 rejeita, 15 aceita). Passo manual do dono: atualizar o comentário do `.env.example` (não editado pelo agente por regra de permissão)
```

```text
ID: MM-CRY-01-1           Severidade: BAIXA
Controle: CRY-01           CWE: 311   OWASP: A04:2025
Local: DATA_DIR/caca-lead.sqlite
Cenario: dados pessoais em repouso sem criptografia; perda ou cópia do disco expõe leads.
Correcao proposta: documentar como requisito o disco cifrado (BitLocker/FileVault/LUKS) no README e em docs/PRIVACIDADE.md, ou registrar exceção.
Estado: NAO CONFORME (risco com mitigação, sem exceção formal)
Mitigação: exigir disco cifrado (BitLocker, FileVault ou LUKS) e DATA_DIR fora de pastas sincronizadas; secure_delete e retenção reduzem o dado em repouso, mas não o criptografam.
Dono: humano (decidir entre cifrar o disco e registrar exceção).
Situacao: ABERTO — PARA DECISÃO DO DONO
```

```text
ID: MM-WEB-08-1           Severidade: BAIXA
Controle: WEB-08           CWE: 319   OWASP: A04:2025
Local: apps/server/src/app.ts:134-136 (HTTP em 127.0.0.1); auth.ts (Secure só em https)
Cenario: a senha trafega em HTTP no loopback (não sai da máquina). Fica fora do controle se alguém expuser a porta por proxy.
Correcao proposta: registrar exceção em SECURITY-EXCEPTIONS.md com a justificativa do loopback.
Estado: NAO CONFORME (risco com mitigação, sem exceção formal)
Mitigação: escuta só em 127.0.0.1, checagem de Host e Origin, cookie HttpOnly e SameSite=Strict, CSP; Secure é ativado quando o protocolo é https. Não expor a porta por proxy sem TLS.
Dono: humano (decidir registrar exceção).
Situacao: ABERTO — PARA DECISÃO DO DONO
```

```text
ID: MM-SUP-06-1           Severidade: BAIXA
Controle: SUP-06           CWE: 1104
Local: README.md
Cenario: sem tabela de fim de suporte (Node 24, React 19, Vite 8, Fastify 5).
Correcao proposta: adicionar a tabela, conferida em endoflife.date.   Situacao: ABERTO
```

```text
ID: MM-GIT-08-1           Severidade: BAIXA
Controle: GIT-08           OWASP: A08:2025
Local: histórico git
Cenario: commits sem assinatura; merges em development feitos localmente, sem CI remoto.
Correcao proposta: assinar commits (SSH ou GPG) e passar os merges por PR no GitHub com CI (ação humana).
Situacao: ABERTO
```

```text
ID: MM-SUP-05-2           Severidade: ALTA (crítica fora de alcance, guia 1.6)
Controle: SUP-05           Advisory: GHSA-ghv9-86vm-4v8m (CVSS 9.2)
Local: package-lock.json, `cross-spawn` 7.0.6, dependência de DESENVOLVIMENTO trazida só por `eslint` 10.15.0
Cenario: aviso novo no osv-scanner (2026-12-01). O pacote só roda no lint do desenvolvedor, nunca no servidor nem com entrada de usuário: não alcançável pela aplicação. Pelo guia 1.6, crítica fora de alcance é ALTA, prazo de 7 dias.
Correcao proposta: versão corrigida 7.1.0 (publicada em 2026-11-28). O `.npmrc` tem `min-release-age=7` (quarentena de versões novas), então a instalação só é permitida a partir de 2026-12-05. NENHUMA exceção e NENHUM override foi criado agora. Depois dessa data: `npm install cross-spawn@7.1.0 --save-dev --save-exact` (ou `overrides: { "cross-spawn": "7.1.0" }` no package.json da raiz, se o eslint não aceitar), `npm run lint`, `npm test` e `osv-scanner scan source -r .`.
Dono: Henrique Molinari.   Prazo: 2026-12-05 (7 dias a contar de 2026-11-28).
Situacao: ABERTO
```

## 6. NÃO VERIFICADO e o que falta

| Item | O que falta | Quem |
|---|---|---|
| Busca real (HN, GitHub, Stack Exchange com gzip, Claude web_search) | `.env` com chaves e `npm run smoke -- <url>` | Humano |
| GIT-01 a GIT-07, CI-10, Portão 3 | Criar o remoto, proteger `main` e `development`, ativar secret scanning e push protection, ver o CI e o CodeQL verdes | Humano |
| SEC-05, LOG-03, Portão 4 | Teto de gasto e alerta na chave da Anthropic | Humano |
| SEC-06, SEC-07, AGT-10 | Revisar histórico de chat e terminal, chaves SSH e perfis de nuvem da máquina | Humano |
| CRY-05, DB-04 | Política de guarda e rotação do `SESSION_SECRET` (rotação invalida a supressão) e de backup e restauração | Humano |
| Termos dos provedores (Anthropic, GitHub, Stack Exchange, HN) | Leitura dos termos vigentes (`docs/FONTES.md`, `docs/PRIVACIDADE.md` §7) | Humano |
| Navegador real, leitor de tela e ZAP | Rodar Lighthouse/axe e um ZAP baseline contra `npm run demo` | Humano |

## 7. Ações que só o humano pode fazer

1. Criar o remoto no GitHub (privado), proteger `main` e `development` (PR com aprovação e checks obrigatórios) e ativar secret scanning, push protection e Dependabot alerts.
2. Tornar o `CODEOWNERS` efetivo (exigir revisão de code owners na regra da branch).
3. Rodar `npm run smoke -- <url>` com chaves reais, revisar as contagens e conferir à mão uma amostra de 10 links de leads (autor e trecho na fonte).
4. Definir teto de gasto e alerta na chave da Anthropic; usar chave dedicada a este projeto.
5. Levar `docs/PRIVACIDADE.md` a um advogado: base legal, RIPD, aviso ao titular e encarregado.
6. Migrar o trabalho do agente para WSL2 com sandbox (encerra EXC-001).
7. Decidir (nenhuma exceção foi criada por agente): MM-IA-08-1 (opções a, b ou c, abaixo), MM-CRY-01-1 (cifrar o disco ou registrar exceção) e MM-WEB-08-1 (registrar exceção ou manter a mitigação de loopback).
8. Atualizar o comentário do `.env.example` para "APP_PASSWORD com no mínimo 15 caracteres" (o agente não edita esse arquivo; também registrado em `docs/prs/PR-007-achados-auditoria.md` e `PROGRESS.md`).
9. Revisar e fazer o merge de `fix/achados-auditoria`.

### Decisões do dono pendentes

| Achado | Opções |
|---|---|
| MM-IA-08-1 (MÉDIA, autoria em páginas web) | (a) aceitar com exceção formal dele em `SECURITY-EXCEPTIONS.md` (dono e validade); (b) desabilitar leads de fonte `web` vindos de páginas sem autor estruturado; (c) manter e conferir manualmente os leads `web`. Risco descrito em `docs/FONTES.md` |
| MM-CRY-01-1 (BAIXA) | Exigir disco cifrado (BitLocker, FileVault ou LUKS) ou registrar exceção |
| MM-WEB-08-1 (BAIXA) | Registrar exceção com a justificativa do loopback ou manter só a mitigação |

## 8. Exceções (`SECURITY-EXCEPTIONS.md`)

| ID | Exceção | Dono | Validade | Situação na auditoria |
|---|---|---|---|---|
| EXC-001 | `.claude/settings.json` sem bloco `sandbox` (Windows nativo); mitigado por `deny`, `ask` e modo manual | dono do projeto | 2026-12-29 | Vigente; cobre MM-AGT-01-1 |

Riscos aceitos citados em `docs/FONTES.md` (CSS externo, heurística de autoria) ainda **não** estão em `SECURITY-EXCEPTIONS.md` com dono e validade. Recomenda-se registrá-los (MM-IA-08-1).

Proibido concluir que o sistema está seguro: o que está acima é o que foi verificado em 2026-11-29, no commit `7f23840`, com as ferramentas e limites declarados.

## 9. Atualização de superfície: provedor Ollama (PR-009, `feat/provedor-ollama`)

Nova superfície: cliente HTTP restrito ao Ollama local (`apps/server/src/net/ollama-http.ts`) e provedor `llm-ollama.ts`, ativados só com `LLM_PROVIDER=ollama`. O `safe-fetch` NÃO foi relaxado. Controles: `OLLAMA_HOST` validado na configuração (somente loopback, `http`, sem credenciais, caminho ou parâmetros; recusa a inicialização); cliente de uma função com lista fixa de caminho (`/api/chat`), sem redirecionamento, com limite de tempo, de tamanho e AbortSignal, e conferência do endereço remoto do socket; saída do modelo sempre validada com os esquemas Zod estritos; conteúdo externo como dado delimitado; nenhuma verificação em código foi alterada. Nenhuma rota nova e nenhuma dependência nova. Sem novo achado. Evidência: testes em `ollama-http.test.ts`, `llm-ollama.test.ts`, `e2e-ollama.test.ts`, `config.test.ts`. NÃO VERIFICADO: comportamento com um Ollama real (ver README) e o risco residual de um processo local malicioso escutando na porta configurada (fora do modelo de ameaça de uma aplicação local de usuário único).
