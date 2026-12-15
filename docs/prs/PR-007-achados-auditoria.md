# fix(seguranca): correções dos achados da auditoria (MM-DATA-03-1, API-08-1, AUTHN-03-1, LOG-01-1, IA-07-1, AUTHN-02-1)

## 1. Branch e base
- Branch: `fix/achados-auditoria` (criada a partir de `docs/auditoria`, que contém `SECURITY-REPORT.md`)
- Base: `development`

## 2. O quê e por quê
Corrige os achados corrigíveis do `SECURITY-REPORT.md`, um commit por achado, cada um com teste que falhava antes. Os achados que dependem de decisão do dono ficam abertos e documentados, sem exceção criada.

## 3. Mudanças (um commit por achado)
- `640055e` MM-DATA-03-1 (MÉDIA): `PRAGMA secure_delete=ON` em `openDb` e `scrubWal` (`wal_checkpoint(TRUNCATE)`) após `SearchRepo.delete` e `Store.purgeOlderThan`. Teste lê os bytes de `.sqlite` e `-wal` com marcador sintético. A supressão (pedido do titular) não apaga leads; a exclusão da busca é o caminho de remoção. Exclusões de lead duplicado durante a busca (`deleteLead`) não fazem checkpoint (o `secure_delete` zera a página; o quadro antigo do WAL some no próximo truncamento).
- `a66214e` MM-API-08-1: `safe-fetch.ts` não lê o corpo de resposta de redirect (destrói resposta e conexão). Teste com corpo infinito.
- `e0f6cac` MM-AUTHN-03-1: `LoginLimiter` com bloqueio progressivo (5 falhas: 1 min; 2, 4, 8, teto 15 min; sucesso zera; histórico esquecido após 1 h; rejeição mantida durante o bloqueio). Risco residual (DoS local) em `docs/SEGURANCA-NA.md`. Teste `login-limiter.test.ts`.
- `4635428` MM-LOG-01-1: eventos `login_failed`, `login_locked`, `login_ok`, `logout`, `export` (campo `format`), `search_deleted`, `suppress_added`, sem senha, cookie, IP nem identificador. Teste `security-log.test.ts`.
- `6d3b3d5` MM-IA-07-1: reserva em voo = `max_tokens` + entrada estimada (caracteres de system, messages e tools divididos por 3). Teste em `llm.test.ts`.
- `0d2bd47` MM-AUTHN-02-1: `APP_PASSWORD` com `min(15)`; `config.test.ts` (14 rejeita, 15 aceita).
- Documentação: `SECURITY-REPORT.md` (corrigidos com commit e evidência, recontagem, tabela de IDs, decisões do dono), `docs/FONTES.md` (MM-IA-08-1 aberto), `PROGRESS.md`.

## 4. Como testar
```
npm ci --ignore-scripts && npx vitest run && npm run typecheck && npm run lint && npm run build
```

## 5. Comandos executados e saída resumida real
- `npx vitest run` (PowerShell): 23 arquivos, 590 testes passando.
- `npm run typecheck`, `npm run lint`, `npm run build`: sem erros ("built in 156ms").
- `semgrep scan --config p/default --config p/secrets --config .semgrep --error --metrics=off`: 271 regras, 109 alvos, 0 achados.
- `gitleaks git --redact`: no leaks found (o hook barrou uma constante de teste com nome `PASSWORD_*`; renomeada, sem desligar regra).
- `osv-scanner scan source -r .`: No issues found. `npm audit`: found 0 vulnerabilities.

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: nenhuma rota nova; limitador mais brando no início mas rejeição mantida
- [x] Esquema de entrada estrito: sem mudança de contrato
- [x] Consulta parametrizada; saída codificada: inalterado (os PRAGMA são literais)
- [x] Limite de requisições e de tamanho: redirect sem leitura de corpo; limitador de login progressivo
- [x] Erro falha fechado; evento registrado sem dado sensível: eventos de segurança novos, testados sem PII
- [x] Teste de permissão negada e de entrada inválida: existentes mais os novos

## 7. Segurança e dados pessoais
Sem dependências novas, sem superfícies novas, sem segredos no diff. O descarte físico reduz o dado pessoal recuperável em disco.

## 8. Riscos e NÃO VERIFICADO
- ABERTO PARA DECISÃO DO DONO, sem exceção criada: MM-IA-08-1 (autoria em páginas web; opções a, b, c em `SECURITY-REPORT.md` e `docs/FONTES.md`), MM-CRY-01-1 (SQLite sem criptografia em repouso: NÃO CONFORME com mitigação de disco cifrado) e MM-WEB-08-1 (HTTP em loopback: NÃO CONFORME com mitigação).
- Passo manual do dono (MM-AUTHN-02-1): atualizar o comentário do `.env.example` para "APP_PASSWORD com no mínimo 15 caracteres" e refletir no README. O agente não lê nem edita esse arquivo.
- Quem já tem `APP_PASSWORD` de 12 a 14 caracteres precisa trocá-la: o servidor passa a recusar a inicialização.
- `secure_delete` e `wal_checkpoint(TRUNCATE)` foram verificados no Windows com `node:sqlite`; em outros sistemas de arquivos, o SSD pode manter cópias físicas fora do alcance do SQLite (NÃO VERIFICADO; disco cifrado mitiga).
- O contador do limitador de login fica em memória (reiniciar o processo o zera).

## 9. Parecer do revisor
(pendente)

## 10. Status
Rascunho

### Parecer do revisor
APROVADO (revisor-seguranca, opus) em f2f34b7: 590 testes, semgrep/gitleaks/osv/npm audit limpos; DATA-03-1 verificado nos bytes de .sqlite/-wal/-shm; AUTHN-03-1 sem bypass por Host/X-Forwarded-For; LOG-01-1 conferido no log real do demo. Resíduo BAIXA: deleteLead (troca de duplicado) deixa o lead substituído no -wal até o próximo delete/purge.
Status: Mergeado em development.
