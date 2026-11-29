# feat(engine): orquestração da busca, rotas reais, exportação, smoke e demo (fase 2B)

## 1. Branch e base
- Branch: `feat/motor-orquestracao` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Liga o núcleo do motor (PR-003) ao produto: orquestrador de buscas em rodadas, rotas reais com SSE e exportação CSV/XLSX, `npm run smoke`, modo demonstração com dados sintéticos e testes de ponta a ponta. O PR-004 é reservado à interface.

## 3. Mudanças
- `engine/orchestrator.ts`: uma busca por vez (409 `conflict`), tarefa assíncrona. Fluxo: produto -> perfil -> rodadas (5 ângulos em paralelo, limite `SEARCH_CONCURRENCY`; foco principal, sinônimos, adjacente; janela 12 e depois 24 meses) -> conectores (web, github, hackernews, stackexchange) -> exclusões -> verificação em código -> notas e sinais do LLM -> pontuação -> contatos por código -> dedupe -> persistência. Continua depois da meta até 2 rodadas seguidas sem lead novo ou limite (`LIMIT_*`, minutos incluídos); abaixo de `MIN_LEADS_TARGET`: `incomplete` com número real e motivo, sem preencher com dados fracos. Falha de fonte (`SourceError`) vira `warning`, espera com teto (retryAfter) e segue com as demais; fonte bloqueada é desativada na busca. Cancelamento por `AbortSignal` efetivo mesmo se a fonte ignorar o sinal. `confirmedOrgDomain` nunca é preenchido (nenhuma etapa confirma domínio por código; não vem do LLM nem de post); contato só do site declarado no perfil.
- `searches-repo.ts` + migração 2: persistência SQLite de buscas e leads; descartes só como contagem por motivo (nenhum identificador); buscas interrompidas por reinício viram `failed`.
- Rotas reais (`routes/searches.ts`): POST (202), current, DELETE (cancela e apaga), cancel, leads, `export.csv`, `export.xlsx`, `events` (SSE com snapshot, keep-alive e evento final) e suppress. `GET /api/session` devolve `demo: true` no modo demo (shared e `docs/API.md` atualizados; `SearchProgress` ganhou `candidates`, `verified`, `sources` opcionais).
- `export/`: CSV UTF-8 com BOM, `;`, CRLF; XLSX por `write-excel-file` 4.1.1 (células de texto). Neutralização igual nos dois: valor que comece com `=`, `+`, `-`, `@`, tabulação, CR ou LF (ignorando espaços iniciais) recebe prefixo apóstrofo (`+55 11 ...` sai `'+55 11 ...`, legível).
- `llm.ts`: `proposeQueries` aceita `focus` e `avoid` (consultas já usadas, como dado delimitado).
- `npm run smoke -- <url>`: busca real; imprime só contagens (total, por fonte, descartes por motivo, preenchimento por coluna, tempo, chamadas, tokens). NÃO foi executado (usa chave real).
- `npm run demo` (`src/demo.ts`, não importado por `main.ts`): mesmo servidor com LLM, fontes e HTTP sintéticos (`src/demo/synthetic.ts`); senha e segredo gerados em memória e impressos só para a demo; banco em memória; 127.0.0.1. URL qualquer: mais de 20 leads; `https://exemplo.invalid/pouco`: busca incompleta.
- Dependências: `write-excel-file` 4.1.1 (MIT, uma dependência: fflate) e `fflate` 0.8.3 (dev, testes); avaliadas e descartadas: `xlsx`, `xlsx-js-style`, `exceljs` (ver `docs/DEPENDENCIAS.md`).

## 4. Como testar
```
npm run typecheck && npm run lint && npm test
npm run demo            # abrir o endereço impresso e usar a senha impressa
semgrep scan --config p/default --config .semgrep --error --metrics=off
gitleaks git --redact ; osv-scanner scan source -r . ; npm audit
npm run smoke -- https://github.com/dono/repo   # SOMENTE o dono, com .env real
```

## 5. Comandos executados e saída resumida real
- `npm run typecheck`: sem erros. `npm run lint`: sem erros.
- `npm test`: 18 arquivos, 492 testes passando (inclui `export.test.ts`, `orchestrator.test.ts`, `searches-repo.test.ts` e `e2e.test.ts`).
- Semgrep (p/default + .semgrep, `--error --metrics=off`): 0 achados. Gitleaks: no leaks found. OSV-Scanner: No issues found. `npm audit`: 0 vulnerabilidades.
- `npm run demo`: servidor sobe em 127.0.0.1 e imprime endereço e senha de demonstração (verificado por execução rápida). `npm run smoke`: NÃO executado (usa chave real).

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: toda rota nova sob o hook global de sessão (inclui SSE e exportações); aplicação local de usuário único, sem dono por objeto além da sessão; teste de 401 em todas.
- [x] Esquema de entrada estrito e DTO de saída: Zod estrito nas entradas; respostas validadas por `SearchSchema`/`LeadsResponseSchema` nos testes.
- [x] Consulta parametrizada; saída codificada: SQL parametrizado; exportações com neutralização de fórmulas; cabeçalhos de segurança também no SSE.
- [x] Limite de requisições e de tamanho: limite global existente; limites de busca (`LIMIT_*`) aplicados e testados.
- [x] Erro falha fechado; sem dado sensível: erros sem stack; logs só com códigos e contagens (teste confere ausência de nomes).
- [x] Teste de permissão negada e entrada inválida: 401 sem sessão, 400 por entrada/URL inválida, 404 para id desconhecido, 409 para busca simultânea.

## 7. Segurança e dados pessoais
- Dados pessoais de leads só no SQLite local e nas exportações; descartes são contagens. Logs sem nome, URL de post, trecho ou contato.
- Contatos só por código e só do site declarado no perfil; e-mail de GitHub/commits nunca usado (o tipo de entrada nem tem o campo).
- Modo demo não lê `.env`, não usa chave nem rede; só dados fictícios.
- Dependências novas registradas; `npm audit` e OSV limpos.

## 8. Riscos e NÃO VERIFICADO
- Nenhuma busca real foi feita (smoke não executado): comportamento com HN, GitHub, Stack Exchange (inclusive gzip real) e Claude web_search continua NÃO VERIFICADO até o dono rodar `npm run smoke`.
- A busca de supressão no smoke usa banco em memória (não lê supressões do arquivo real); no servidor real a supressão é aplicada.
- Falhas de rede durante a verificação (`fetchOriginal`) viram `fonte_inacessivel` sem espera por retry-after (só a busca e o perfil têm espera).
- Custo: o limite de tokens considera as chamadas em voo pelo `max_tokens` reservado; o gasto real de entrada de uma chamada em andamento só é conhecido ao fim dela, então o teto de tokens pode ser ultrapassado por, no máximo, os tokens de entrada das chamadas simultâneas (até SEARCH_CONCURRENCY). Buscas web têm teto rígido (reserva antes da chamada); chamadas ao modelo e minutos também.
- O front (PR-004) ainda não consome `demo`, `candidates`, `verified`, `sources`.

## 9. Parecer do revisor
**APROVADO com ressalvas.** Correções feitas antes do merge (um commit por grupo, teste primeiro):
- O1 MÉDIA: teto de buscas web rígido. O cliente reserva o orçamento antes da chamada (atômico), passa `max_uses = min(pedido, restante)`, devolve o que não foi usado e para o laço de `pause_turn` quando o orçamento da busca acaba; sem orçamento, `limite_buscas_web` (o conector web vira `unsupported` e a fonte é desativada com aviso). Teste: limite 5 com 4 buscas simultâneas de 3 nunca passa de 5.
- O2 BAIXA: o prazo em minutos aborta a busca (AbortSignal) mesmo com chamadas em voo; nova chamada ao modelo é recusada quando tokens usados mais o `max_tokens` reservado das chamadas em voo já alcançam o teto; texto do §8 corrigido.
- O3 BAIXA: `signal` da busca repassado ao SDK (`messages.create(..., { signal })`); `start` só aceita nova busca depois que a anterior terminou de fato (409 enquanto encerra). Testes de sinal repassado, 409 durante o encerramento e prazo com fonte travada.
- T1 BAIXA: teste de desempenho de verify com limite folgado (5 s) e prova de crescimento linear (4x o tamanho em menos de 10x o tempo), estável sob carga.
- O1 residual MÉDIA: a ferramenta `web_search` é recriada a cada turno de `pause_turn` com `max_uses = orçamento - usados`, contando as buscas pelos blocos `server_tool_use`/`web_search_tool_result` realmente retornados (ou pelo contador de uso, o maior); com restante 0 não há nova chamada. Teste do PoC: limite 3, turno 1 usa 1, turno 2 recebe `max_uses` 2 (total 3, nunca 4).

## 10. Status
Rascunho

### Parecer final (revisor-seguranca, modelo opus)
APROVADO em e02ec40 com uma ressalva MÉDIA (O1 residual: max_uses por turno de pause_turn), corrigida em 6c0084d com teste do PoC (limite 3 => nunca 4). Mutantes: o revisor reverteu 7 correções numa cópia e cada uma quebrou o teste correspondente. O delta 6c0084d foi conferido por testes (502 passando) e será reexaminado na auditoria da fase 4.
Risco registrado (BAIXA): a reserva de tokens cobre só `max_tokens`; tokens de entrada de chamadas simultâneas podem exceder o teto.
Status: Mergeado em development.
