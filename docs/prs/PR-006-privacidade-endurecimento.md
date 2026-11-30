# feat(privacidade): documento de privacidade, endurecimento da verificação de autoria e ajustes de interface e smoke

## 1. Branch e base
- Branch: `feat/privacidade-endurecimento` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Registra o tratamento de dados pessoais (LGPD) a partir do que o código faz, fecha os riscos R1 (autoria atribuída a partir de bloco de comentário sem marcação) e R2 (texto minúsculo ou de contraste quase nulo), deixa a faixa de busca incompleta com uma só frase e corrige o aviso do smoke sobre supressões.

## 3. Mudanças
- `docs/PRIVACIDADE.md`: inventário, finalidade, base legal proposta (art. 7º, IX; MARCADA PARA REVISÃO DE ADVOGADO), retenção, supressão (limites), envio à Anthropic (itens NÃO VERIFICADO com passo manual), direitos do titular, dados não coletados, riscos.
- R1 (`engine/verify.ts`, `cleanInside`): o trecho precisa estar em p, h1-h6, li ou blockquote (marcação em linha ignorada) ou no próprio contêiner; sub-bloco que contenha h2-h6, `<b>`/`<strong>`/`<cite>`/`footer`/`time`, `<a>` com href de perfil (`/u/`, `/user/`, `/users/`, `/@`, `/profile`, `mailto:`) ou `<a>` dentro de lista repetida (2+ `li`) descarta a autoria do documento. Antes só b/strong/cite/footer/time e invólucros anônimos descartavam.
- R2 (`engine/text.ts`): `font-size` até 2px (ou 1,5pt, 0,125em/rem, 12,5%) é oculto; cor e fundo declarados com razão de contraste WCAG < 1,05 (por exemplo `#fefefe` sobre `#fff`) são ocultos; sem fundo declarado, compara com branco.
- Front (`Results.tsx`): a faixa mostra uma frase: "N leads verificados encontrados (meta mínima: M). Motivo: ...", sem repetir a contagem que o servidor já coloca no motivo. `docs/img/04-incompleta.png` regenerada e conferida.
- `db.ts`: `copySuppressionReadOnly`; `smoke.ts` carrega a lista de supressão do `DATA_DIR` real em modo somente leitura (banco de buscas continua em memória; arquivo inexistente = 0, sem criar nada; falha de leitura imprime aviso em stderr).
- Supressão alinhada ao que a tela promete (`src/suppression.ts`, `db.ts`, `engine/exclusions.ts`, `orchestrator.ts`, `SuppressForm.tsx`): e-mail (endereço + domínio, exceto provedores públicos), URL de perfil (plataforma+usuário), @usuário, usuário puro, URL de site e domínio viram chaves; só o HMAC de cada chave é gravado (chave antiga de usuário/domínio puro continua compatível). O pipeline confronta usuário, (plataforma, usuário), e-mail extraído e domínios (site, organização, com subdomínios); contato suprimido sai do lead. Testes: `test/suppression.test.ts` (e-mail, URL de perfil, @user, domínio, nada em claro) e orquestrador (contato removido; domínio descarta o lead).

## 4. Como testar
```
npm ci --ignore-scripts && npm run build
npx vitest run
APP_PASSWORD=... SESSION_SECRET=... ANTHROPIC_API_KEY=fake-key-for-startup-test PORT=8799 DATA_DIR=<pasta temporária> npm start
node apps/web/scripts/capturas.mjs   # opcional; regenera docs/img
```

## 5. Comandos executados e saída resumida real
- `npx vitest run`: 21 arquivos, 581 testes passando (novos: 12 de supressão; 9 de R1 descartando, 1 de R1 válidos, 6 de R2 ocultos + 3 legíveis, 1 de faixa web, 2 de supressão do smoke).
- `npm run typecheck`: sem erros. `npx eslint .`: sem saída (sem problemas).
- `semgrep scan --config p/default --config .semgrep --error --metrics=off`: 268 regras, 100 arquivos, 0 findings.
- `gitleaks git --redact`: 75 commits, no leaks found.
- `osv-scanner scan source -r .`: 326 pacotes, No issues found. `npm audit`: 0 vulnerabilities.
- Ponta a ponta (`npm ci --ignore-scripts`, `npm run build`, `npm start` com variáveis só no ambiente do processo e DATA_DIR temporário): sobe em 127.0.0.1:8799; `GET /` serve o front; `GET /api/health` 200 com cabeçalhos de segurança (CSP, nosniff, DENY etc.); rota de busca sem sessão 401; login com senha errada negado (403; o login exige `Origin` da mesma origem); login correto 200 com cookie `HttpOnly; SameSite=Strict`. Buscas com URL `.invalid`, `https://example.com/` e um repositório público de exemplo terminaram `failed` com mensagens amigáveis em português ("Não foi possível abrir o site...", "O site tem pouco texto legível...", "O repositório não tem README..."). Nas respostas HTTP, no SSE e no log do servidor: 0 ocorrências de chave, senha, segredo, stack, caminho de arquivo ou URL do provedor.

## 6. Checklist de aceite (guia, seção 4.1)
- [x] Autenticação e autorização: nenhuma rota nova; negar por padrão mantido (401 sem sessão verificado)
- [x] Esquema de entrada estrito e DTO de saída: sem mudança de contrato
- [x] Consulta parametrizada; saída codificada: `copySuppressionReadOnly` usa parâmetros
- [x] Limite de requisições e de tamanho: inalterado
- [x] Erro falha fechado; sem dado sensível no log: verificado no ponta a ponta
- [x] Teste de permissão negada e de entrada inválida: existentes; novos testes de descarte (R1/R2)

## 7. Segurança e dados pessoais
Nenhuma superfície nova. O smoke passa a ler (somente leitura) os hashes HMAC de supressão do arquivo real; não imprime nada deles. Sem dependências novas. Sem segredos no diff (variáveis fictícias só no ambiente do processo de teste).

## 8. Riscos e NÃO VERIFICADO
- Caminho "chave falsa rejeitada pelo provedor" não foi exercitado de ponta a ponta: as três URLs testadas falharam antes da primeira chamada ao modelo. Por leitura, falha de chamada vira erro genérico ("Erro interno durante a busca.") sem repassar a mensagem original. Passo manual: usar um repositório com README longo e a chave falsa, e conferir resposta e log.
- R1 ficou mais conservador: artigos com `<section>` contendo subtítulos h2-h6 ou links de perfil dentro do mesmo sub-bloco do trecho perdem a autoria por meta author (descarta na dúvida; menos leads possíveis, nunca lead falso).
- R2 só vale quando as cores são declaradas inline em formato hex/rgb/branco/preto; nomes de cor além de `white`/`black` e CSS externo seguem fora (risco aceito em `docs/FONTES.md`).
- Supressão: lista de provedores públicos de e-mail e de hosts de plataforma é estática e incompleta; link de post sem autor identificável não suprime nada (PRIVACIDADE.md, seção 6).
- `npm run smoke` com busca real NÃO foi executado (usa chave real); a leitura de supressão foi testada em unidade com arquivo temporário.
- `02-progresso.png` não foi regenerada (progresso terminou rápido demais na demo); mantida a versão anterior.
- Base legal, retenção física do SQLite (WAL) e termos do provedor de IA: NÃO VERIFICADO, passos em PRIVACIDADE.md.

## 9. Parecer do revisor
- v1: REPROVADO. Achados: P1 (ALTA) host do `postUrl` de lead web não confrontado com a supressão; P2 (MÉDIA) e-mail suprimido do site do lead só apagava o campo; P3 (BAIXA) normalização de Gmail (+tag, pontos), unicode/punycode, `github.com/orgs/x`, domínio-pai que é sufixo público, falta de teste de que o smoke não altera o arquivo real; R1 residual (MÉDIA) nome em `span.nick`/classes nick|user|name|handle, `img alt` e `dl/dt` dentro do `<article>` ainda atribuídos ao meta author.
- Correções (v2): P1 `postUrl` entra nos domínios da supressão para platform web (verificação inicial e `screenCandidate`); P2 lead descartado como `suprimido`; P3 todas as normalizações acima, mais teste que compara byte a byte o `.sqlite` e o `-wal` antes e depois da leitura do smoke (o `-shm`, índice de memória sem dados, é excluído da comparação); R1 nome em classes nick/user/username/name/handle/login, `img` com `alt`, `dl`/`dt`/`dd` dentro do artigo descartam a autoria de documento. Testes novos para cada item. Reparecer: (pendente).
- Parecer v2: APROVADO com riscos registrados. Fechamento do risco MÉDIA residual: nome em `<a>` com href externo (qualquer link que não seja âncora `#` no sub-bloco do trecho), classes who/by/from/poster/writer/commenter/reply e `<h1>` adicional no sub-bloco descartam a autoria de documento (com testes). Riscos BAIXA registrados em PRIVACIDADE.md: `medium.com/@joao` gera só `joao`; listas de sufixos e de provedores parciais; e-mail corporativo suprime a organização.

## 10. Status
Mergeado em `development` (merge feito pelo humano; hash a registrar)
