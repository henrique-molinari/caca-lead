# perf(ollama): consultas curtas, saídas compactas e filtros baratos para o modo gratuito

## 1. Branch e base
- Branch: `feat/desempenho-ollama` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Teste real do dono com o modo Ollama (WeasyPrint, 20 a 30 min): 5 leads incompletos, 30 chamadas de cerca de 60 s, só 4 consultas, e Hacker News e Stack Exchange sem nenhum candidato. Objetivo: chegar perto de 20 leads em até cerca de 30 min sem afrouxar nenhuma verificação.

## 3. Mudanças
- Diagnóstico (APIs oficiais reais, só contagens): HN (Algolia) e Stack Exchange exigem TODAS as palavras da consulta. "preciso de uma ferramenta para converter HTML em PDF com Python" devolveu 0; "html pdf" devolveu 30 em cada. O gzip funciona. Sem token, o GitHub limita a 60 requisições por hora (medido: `core 0/60` depois de uma busca).
- `engine/keywords.ts` (novo) e `connectors/common.ts`: toda consulta vira as 4 últimas palavras-chave (sem palavras funcionais PT/EN), com redução para as 2 últimas se vier vazio e memória das consultas já feitas por conector e janela. Usado por HN, Stack Exchange e GitHub.
- `engine/fallback-queries.ts`: consultas de 2 a 4 palavras; com as palavras do assunto do produto (tiradas do texto dele, sem o nome do produto) usa pares delas.
- `engine/llm-ollama.ts`: `num_ctx` 4096, `keep_alive` 30 min, entrada recortada; perfil, consultas e avaliação em formato COMPACTO convertido e revalidado pelos esquemas Zod estritos; uma geração de consultas por foco (todos os ângulos numa chamada), filtrada por palavras do assunto; avaliação em lotes de até 6 itens com uma linha `[n, nota, menor, sensivel]` por item; o trecho do sinal é uma frase literal do texto, escolhida em código, e o tipo do sinal também; alcance (neutro 3) e evidência por código; schema sem `items:false` (o Ollama o recusa).
- `engine/cues.ts` (novo) e `orchestrator.ts`: filtro barato em código, só no modo Ollama (`prefilter`): sem indício de pedido ou dor, o candidato é descartado como `sem_sinal` antes de buscar a fonte (poupa cota) e antes do modelo. O aviso de fonte repetido não vira aviso novo.
- Verificações em código NÃO alteradas: `git diff development` de `verify.ts`, `contacts.ts`, `scoring.ts` e `safe-fetch.ts` está vazio.
- Docs: README (tempos medidos, modelo recomendado, token do GitHub gratuito sem escopos, `ollama stop`), `docs/FONTES.md` (consultas curtas e cotas).

## 4. Como testar
```
npm ci --ignore-scripts && npm run build && npm run lint && npm test
# real (precisa do Ollama e do modelo): LLM_PROVIDER=ollama, APP_PASSWORD, SESSION_SECRET
npm run smoke -- https://github.com/Kozea/WeasyPrint     # com GITHUB_API_TOKEN para não bater em 60/h
```

## 5. Comandos executados e saída resumida real
Medições reais (qwen2.5:7b-instruct, RTX 3050 Ti 4 GB, sem `GITHUB_API_TOKEN`, `LIMIT_MAX_MINUTES=20`, só contagens):

| Execução | Leads | Tempo | Chamadas ao modelo | Observações |
|---|---|---|---|---|
| Antes (dono), repo WeasyPrint | 5, `incomplete` | 1800 s | 30 | 1 rodada, 4 consultas, HN e SE com 0 |
| Intermediária, repo WeasyPrint | 16, `incomplete` | 1200 s | 41 | todos GitHub; HN e SE 0; 109 `fonte_inacessivel` (cota) |
| Final, site weasyprint.org | **51, `completed`** | 1200 s | 125 | 32 HN + 19 SE; 77 consultas por fonte, 4 rodadas, 1929 candidatos, 420 verificados, 1589 `sem_sinal`, 174 `fonte_inacessivel`, 8 `menor_ou_sensivel`; contatos 0/51 |
| **Corrigida (v1 reprovada, D1/D2), site weasyprint.org, 12 min** | **12, `incomplete`** | 720 s | 26 | 12 HN e 0 SE (Stack Exchange bateu na cota: `fonte_stackexchange_rate_limited`); 23 a 24 consultas por fonte, 2 rodadas, 594 candidatos, 76 verificados, 492 `sem_sinal`, 56 `fonte_inacessivel` (cota do GitHub sem token), 31 robôs, 2 `menor_ou_sensivel`; contatos 0/12. Motivo de ficar abaixo de 20: o limite de 12 min (a medição anterior teve 20 min) e a cota do Stack Exchange; a correção D1 deixa o filtro mais estrito, então o número cai em relação aos 51 da versão antes da correção (que inflava notas). |
| Final, repo WeasyPrint | NÃO COLETADO | n/a | n/a | iniciada, não terminou antes do fechamento |
| Segundo repositório | NÃO EXECUTADO | n/a | n/a | sem cota do GitHub sem token e sem tempo |

Latência por chamada (12 posts sintéticos, lotes de 6): 7B antes 28 a 47 s por lote, 7B final cerca de 6,5 s (concordância 11/12). `qwen2.5:3b-instruct` final: 1 a 3 s por lote, concordância 7/12 (perde 4 dos 6 pedidos, 1 falso positivo). `llama3.2:3b` foi medido só na versão anterior (concordância 8/12) e não na final. Recomendação: 7B como padrão.

Verificações finais (PowerShell, ver seção 5 do registro no commit final): suíte completa 3 vezes seguidas, typecheck, build, lint, semgrep, gitleaks, osv-scanner e npm audit: resultados abaixo.

- `npm test` (PowerShell) 3 vezes seguidas: as 3 com `Test Files 30 passed (30)` e `Tests 675 passed (675)` (antes deste PR: 655 em 28 arquivos).
- `npm run build` (typecheck de shared, server e web incluído): ok, "built in 221ms". `npm run lint`: sem erros.
- `semgrep scan --config p/default --config .semgrep --error --metrics=off`: 268 regras, 119 arquivos, 0 achados.
- `gitleaks git --redact`: no leaks found.
- `npm audit`: 0 vulnerabilities.
- `osv-scanner scan source -r .`: **1 achado novo, fora deste PR**: GHSA-ghv9-86vm-4v8m (CVSS 9.2) em `cross-spawn` 7.0.6, dependência de DESENVOLVIMENTO trazida só pelo `eslint` 10.15.0; corrigido em 7.1.0 (publicado em 2026-11-28). O `.npmrc` tem `min-release-age=7`, então a versão corrigida só pode ser instalada a partir de 2026-12-05 sem quebrar a quarentena; não alterei dependências neste PR. Ação do dono: depois dessa data, atualizar (por exemplo `overrides` de `cross-spawn` para 7.1.0 ou superior, ou nova versão do eslint) e rodar o osv-scanner de novo. O pacote não entra no servidor em produção nem processa entrada de usuário.
- Verificações em código: `git diff development --stat` de `verify.ts`, `contacts.ts`, `scoring.ts` e `safe-fetch.ts` vazio.
- Smoke real: ver a tabela acima. O smoke do repositório WeasyPrint com a versão final NÃO foi coletado (dois processos terminaram sem gravar saída); o de `weasyprint.org` com o código corrigido foi coletado (12 leads em 12 min).

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: N/A, nenhuma rota nova.
- [x] Esquema de entrada estrito: saída do modelo validada com Zod estrito (formato compacto e esquemas do motor).
- [x] Consulta parametrizada; saída codificada: N/A.
- [x] Limite de requisições e de tamanho: consultas já feitas não repetem (poupa cota); tetos de chamadas e tokens mantidos.
- [x] Erro falha fechado; evento registrado sem dado sensível: sem mudança; avisos de fonte deduplicados.
- [x] Teste de entrada inválida: linhas inventadas, número fora do lote, elemento extra, JSON inválido.

## 7. Segurança e dados pessoais
Sem rota, dependência ou segredo novos. As medições reais usaram só contagens (nenhum nome, URL de post, trecho ou contato foi impresso ou gravado). Dados de teste dos testes são sintéticos. Mudança de risco consciente: o trecho do sinal e o tipo do sinal passam a ser escolhidos em código a partir do texto verificado, e a nota do modelo é única por item; o trecho de evidência do lead continua sendo o verificado na fonte. Um texto com injeção de prompt que passe pelo filtro de indício pode receber nota alta do modelo e entrar como lead se o autor e o trecho existirem na fonte (comportamento igual ao anterior); contatos continuam só de código.

## 8. Riscos e NÃO VERIFICADO
- Resultado final do repositório WeasyPrint e de um segundo repositório com esta versão: NÃO COLETADO. Passo: `npm run smoke -- <url>` com `GITHUB_API_TOKEN` e `LLM_PROVIDER=ollama`.
- Sem `GITHUB_API_TOKEN` a fonte GitHub fica limitada a 60 requisições por hora: é o gargalo para repositórios; o token gratuito sem escopos está no README.
- O filtro de indício de pedido (palavras e interrogação) elimina candidatos sem esses indícios no trecho inicial: pode perder pedidos escritos sem nenhuma dessas palavras; só elimina, nunca promove.
- A nota única do modelo reduz a nuance do ranking (dor, aderência e momento recebem a mesma nota; alcance é neutro).
- Qualidade em outros produtos, falsos positivos fora dos 12 posts sintéticos e velocidade em outras GPUs: NÃO VERIFICADOS.
- PENDÊNCIA DO DONO (2026-12-05): osv-scanner aponta `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m, CVSS 9.2), só dev via eslint, não alcançável; registrado como MM-SUP-05-2 (ALTA fora de alcance, ABERTO) no SECURITY-REPORT.md. A correção 7.1.0 é de 2026-11-28 e a quarentena do `.npmrc` (`min-release-age=7`) só a libera em 2026-12-05. Sem exceção nem override agora. Comando sugerido para depois dessa data: `npm install cross-spawn@7.1.0 --save-dev --save-exact` (ou `overrides` na raiz), seguido de lint, testes e osv-scanner. Dono: Henrique Molinari.
- Stack Exchange sem chave: a cota diária apareceu como `fonte_stackexchange_rate_limited` na medição do site.

## 9. Parecer do revisor
v1: REPROVADO (revisor). D1 MÉDIA: a nota única virava dor = aderência = momento, alcance fixo 3 e evidência pelo tamanho da frase (80+ caracteres valia 5); nota 2 com frase longa pontuava 52 e entrava, e `evidenceSentence` caía na primeira frase qualquer quando nenhuma tinha indício. D2 BAIXA: o prompt das flags de menor e tema sensível perdeu o "na dúvida, marque 1". D3: registrar o achado do osv-scanner (cross-spawn).

Correções (teste que falhava antes, commit separado):
- D1: só existe sinal com nota do modelo >= 3 E uma frase do texto com indício de pedido ou dor (`evidenceSentence(..., requireCue)`; sem indício, sem trecho). Nota 3 exige pedido explícito (demanda); nota 4 ou 5 aceita também relato de dor. A evidência é fixa (3 para pedido, 2 para dor) e NÃO depende do tamanho; o alcance baixou para 2. Com a pontuação do motor (mínimo 50, inalterada): nota 2 nunca entra; nota 3 com pedido e data conhecida pontua 57 e entra, mas sem data cai para 49 e não entra; nota 3 só com dor não tem sinal; nota 4 e 5 com indício entram, e a 5 pontua mais. Testes: `llm-ollama.test.ts` (limiares via `evaluateLead`) e `cues.test.ts`.
- Expectativas ajustadas nos testes (não enfraquecidas): alcance 3 para 2 e evidência passou a ser exatamente 3 (antes, `>= 3`); o teste antigo "nota 2 gera sinal" foi substituído pelos limiares acima, mais estritos. Os testes ponta a ponta sintéticos continuam passando sem mudança (20+ leads, injeção, JSON inválido).
- D2: o prompt voltou a dizer "na dúvida, marque 1" para menor e sensível; teste confirma o prompt e que menor ou sensível marcado descarta (`menor_ou_sensivel`).
- D3: registrado na seção 8 e no SECURITY-REPORT.md como MM-SUP-05-2; sem exceção nem override.
(pendente: parecer v2)

## 10. Status
Mergeado em development.

### Medição final com o código corrigido (D1/D2) — executada pelo orquestrador
- Comando: `npm run smoke -- https://weasyprint.org/` com `LLM_PROVIDER=ollama`, `LIMIT_MAX_MINUTES=12`, qwen2.5:7b-instruct local, sem `GITHUB_API_TOKEN`.
- Resultado: `incomplete`, **8 leads** (4 GitHub, 4 Hacker News) em 720 s; 537 candidatos, 75 verificados, 2 rodadas, 26 chamadas ao modelo, 33.351 tokens; descartes: sem_sinal 472, robô 29, fonte_inacessivel 25, menor_ou_sensivel 1; contatos 0/8; localização 4/8; avisos: web desativada (Ollama), Stack Exchange com limite de cota.
- Leitura honesta: a medição anterior (51 leads em 20 min) foi feita ANTES da correção D1, que inflava a nota. Com o critério correto, o total cai; o tempo limite de 12 min foi o fator limitante (o padrão do modo Ollama é 60 min). Não foi medida uma execução de 60 min; NÃO VERIFICADO se 20 leads são atingidos nesse tempo.
- Suíte completa: 3 execuções seguidas, 30 arquivos / 681 testes passando; build, lint, semgrep (rc 0), gitleaks e `npm audit` limpos; osv-scanner: apenas MM-SUP-05-2 (cross-spawn, dev, conhecido).

### Parecer v2 e fechamento
v1 REPROVADO (D1 MÉDIA, D2 BAIXA) e v2 REPROVADO só por documentação (README ainda citava os 51 leads anteriores à correção D1): README corrigido pelo orquestrador (51 marcado como obsoleto; medição corrigida 8 leads/12 min; NÃO VERIFICADO para 60 min). D1, D2 e D3 confirmados pelo revisor no código e nos testes. Risco BAIXA aceito e registrado: um item hostil no lote pode empurrar a nota dos vizinhos, mas cada vizinho precisa de frase própria com indício e de verificação na fonte; sugestão opcional (futura): tirar "?" sozinho de REQUEST para a nota 3.
Status: Mergeado em development.
