# PR-004: feat(web): interface React em português

## 1. Branch e base
- Branch: `feat/interface` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Fase 3: interface React + Vite para o fluxo completo (login, URL única, progresso ao vivo por SSE, tabela de leads, exportação, apagar busca), em português do Brasil, responsiva e acessível por teclado, servida pelo próprio servidor a partir de `apps/web/dist`.

## 3. Mudanças
- `apps/web/src/api.ts`: cliente tipado; toda resposta e todo evento SSE são validados com os esquemas de `@caca-lead/shared`; 401 (fora do login) volta ao login; erro de rede e resposta inesperada viram mensagens em português.
- `apps/web/src/App.tsx` e componentes: Login (senha); formulário com um campo de URL e "Buscar leads"; painel de progresso (etapa, fontes consultadas, candidatos, verificados, tempo; `aria-live="polite"`; botão "Cancelar"; reconexão do SSE com aviso); resultado com total (incompleta mostra número real e motivo), tabela com as 7 colunas na ordem de `EXPORT_COLUMNS`, links "Exportar CSV"/"Exportar XLSX" (same-origin), "Apagar busca" com confirmação; avisos das fontes; aviso LGPD sempre visível; formulário discreto de supressão; faixa fixa "DADOS FICTÍCIOS" quando `demo=true`; retoma `GET /api/searches/current` ao abrir.
- Estados de carregando, vazio e erro em sessão, busca e leads. CSS próprio (`styles.css`), sem atributo `style`, sem fonte/CDN externos, contraste AA nos tokens claro/escuro, foco visível, link de pulo.
- `apps/web/vite.config.ts` (build em `apps/web/dist`, proxy `/api` para 127.0.0.1:8787 com reescrita de Origin/Host no dev), `apps/web/tsconfig.json`.
- Fora de `apps/web` (mínimo necessário, na raiz): `package.json` (`typecheck` inclui `apps/web`), `vitest.config.ts` (inclui `*.test.tsx` e JSX automático), `package-lock.json`, `docs/DEPENDENCIAS.md`.

## 4. Como testar
```
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npm run demo            # imprime a senha da execução (dados fictícios)
# abrir http://127.0.0.1:8787, entrar, buscar https://exemplo.invalid/produto e depois https://exemplo.invalid/pouco
```
Desenvolvimento com recarga: `npm run demo` e, em outro terminal, `npm run dev -w apps/web` (http://127.0.0.1:5173).

## 5. Comandos executados e saída resumida real
- `npm run typecheck`: sem erros (shared, server, web).
- `npm run lint`: sem avisos.
- `npm test` (após as correções): 20 arquivos, 532 testes passando (antes das correções: 523; 30 em `apps/web`; os 21 primeiros em `apps/web/test/app.test.tsx`: login e senha errada, carregando/vazio/erro, URL inválida, faixa DADOS FICTÍCIOS, 401 volta ao login, SSE simulado com progresso/aviso/done, retomada e cancelamento, evento inválido ignorado e queda de conexão, tabela com 7 colunas na ordem, texto malicioso como texto, `javascript:`/`data:` sem link, `https` com `rel="noopener noreferrer"`, resposta com URL não-https rejeitada, resumo "incompleta" com motivo, links de exportação, apagar com confirmação, aviso LGPD, supressão, ordem de tabulação).
- `npm run build`: `apps/web/dist` com `index.html`, 1 JS (328 kB, 99,75 kB gzip) e 1 CSS; sem script ou estilo inline.
- Integração com `npm run demo` (porta 8799) e script HTTP/SSE descartável: `GET /` serve o front com CSP `default-src 'self'`; bundle JS servido; 401 sem login; senha errada 401; login; `session.demo=true`; busca `/produto` 202, SSE `progress`+`done`, 32 leads, `completed`, CSV (cabeçalho correto) e XLSX 200; DELETE 204; busca `/pouco` `incomplete` com 7 leads e motivo; suppress 200; logout 200. (Um "FALHA DELETE" do primeiro script foi artefato do script, que enviava `Content-Type: json` sem corpo; o front não envia, e DELETE sem esse cabeçalho devolveu 204.)
- `semgrep scan --config p/default --config .semgrep --error --metrics=off apps packages`: sem achados (código de saída 0).
- `gitleaks git --redact`: 63 commits, nenhum vazamento.
- `osv-scanner scan source -r .`: No issues found (325 pacotes).
- `npm audit`: 0 vulnerabilidades.

- Capturas e teclado (Microsoft Edge instalado, via `playwright-core` com `channel: 'msedge'`, sem baixar navegador; `node apps/web/scripts/capturas.mjs` sobe a demo fictícia na porta 8798): geradas e conferidas visualmente `docs/img/01-login.png`, `03-resultados.png` (faixa DADOS FICTÍCIOS visível, 7 colunas), `04-incompleta.png` e `05-mobile.png` (390 px). Verificações automáticas do script: foco visível (outline sólido de 3 px) em todos os elementos tabulados, ordem de Tab (login: link de pulo > senha; resultados: link de pulo > Sair > URL > Buscar leads > tabela > links), tabela com 7 colunas. Problema achado e corrigido: em 390 px a página tinha rolagem horizontal (622 px de excesso) porque o item de grid não encolhia; corrigido com `min-width: 0` (excesso 0 px). Também corrigido o "Motivo:" repetido. `02-progresso.png` NÃO criada: a demo termina rápido demais para capturar a tela em andamento (o script remove a imagem se o painel não estiver visível); o painel é coberto pelos testes.
- Após as correções: typecheck, lint, `npm test`, semgrep (rc 0; o achado `spawn-shell-true` do script de capturas foi eliminado trocando `npm run demo` por `node --import tsx apps/server/src/demo.ts`, sem shell), gitleaks (nenhum vazamento), osv-scanner (No issues found), `npm audit` (0).

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: o front não decide nada; toda chamada usa o cookie de sessão e 401 volta ao login (testado).
- [x] Esquema de entrada estrito e DTO de saída: respostas e eventos SSE validados com Zod do `shared`.
- [x] Consulta parametrizada; saída codificada: N/A para SQL; React escapa o texto, sem `dangerouslySetInnerHTML`, `javascript:` não vira link (testado).
- [x] Limite de requisições e de tamanho: N/A no cliente (limites no servidor); botões desabilitados durante envio e busca em andamento.
- [x] Erro falha fechado: mensagens genéricas em português, sem stack; nenhuma chave ou segredo no cliente.
- [x] Teste de permissão negada e de entrada inválida: 401, senha errada, URL inválida (400) e resposta fora do esquema.

## 7. Segurança e dados pessoais
- Superfície nova: apenas o front estático. CSP do servidor (`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'`) respeitada: sem inline, sem CDN, sem fonte externa, `assetsInlineLimit: 0`.
- Dados pessoais: só exibidos na tela a partir do servidor; nada em `localStorage`; fixtures dos testes são fictícias (`exemplo.invalid`).
- Links externos só http(s), `target="_blank" rel="noopener noreferrer"`.
- Dependências novas (12, incluindo `playwright-core` 1.65.1 só para o script de capturas; versões exatas, motivo em `docs/DEPENDENCIAS.md`): react, react-dom, vite, @vitejs/plugin-react, @types/react, @types/react-dom, jsdom, @testing-library/{react,dom,user-event,jest-dom}. Nenhum segredo no diff.

## 8. Riscos e NÃO VERIFICADO
- Parcialmente verificado em Edge (ver seção 5). NÃO VERIFICADO: contraste medido por ferramenta (axe/Lighthouse), leitor de tela e a tela de progresso em andamento no navegador. Passos: `npm run build && npm run demo`, abrir o endereço impresso, entrar com a senha impressa, conferir faixa "DADOS FICTÍCIOS", progresso, tabela, exportações; navegar só com Tab/Enter; redimensionar para ~360 px; rodar Lighthouse/axe.
- NÃO VERIFICADO: proxy de desenvolvimento do Vite (`npm run dev -w apps/web`). O `EventSource` real foi exercitado pelo Edge na demo (a busca chegou ao resultado), mas a reconexão após queda só foi testada com EventSource simulado.
- A etapa (`phase`) é exibida como o servidor a envia (`produto`, `rodada N`, `concluindo` têm rótulo; outro texto aparece como texto puro).
- Avisos das fontes só aparecem durante a sessão da página (não são persistidos pelo servidor); ao recarregar, somem.

## 9. Parecer do revisor
APROVADO com ressalvas. Correções aplicadas nesta branch:
- W1 (MÉDIA, `App.tsx` reconexão SSE): na queda consulta `GET /api/searches/current` (401 volta ao login; 404 encerra; status final mostra o resultado) e só reconecta enquanto `running`, com atraso exponencial (1 s, 2 s, 4 s...) e teto de 5 tentativas; depois mostra erro com botão "Tentar novamente". 5 testes novos em `apps/web/test/reconexao.test.tsx` (escritos antes, commit `e679636`; correção `4f3881c`).
- W2 (BAIXA, exportação): antes do download confere `GET /api/session`; 401 volta ao login, outra falha mostra erro e não baixa; 2 testes.
- W3 (BAIXA): testes de `javascript:`/`data:`/`http:` agora passam pelo caminho real (resposta validada pelo esquema do cliente, que rejeita tudo) além do teste direto de `LeadsTable`; teste de reconexão incluído.

## 10. Status
Em revisão (correções do parecer aplicadas)

### Parecer final
APROVADO (revisor-seguranca, opus) com ressalvas W1 (MÉDIA, laço de reconexão SSE), W2 e W3 (BAIXA), todas corrigidas com testes (532 testes). Capturas conferidas visualmente pelo orquestrador (03-resultados, 04-incompleta). Observação para a auditoria: texto da faixa "incompleta" repete a contagem/meta (redação duplicada).
Status: Mergeado em development.
