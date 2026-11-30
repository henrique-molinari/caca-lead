# docs(readme): README completo e roteiro de promoção para main

## 1. Branch e base
- Branch: `docs/readme-e-release` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Fase 5: README de nível profissional em português e documento de preparação da promoção `development` para `main`, sem inventar métrica, recurso ou licença.

## 3. Mudanças
- `README.md`: selos só de versões reais, visão geral, diagramas Mermaid (arquitetura e fluxo da busca), início rápido (Windows e demonstração sem chave), tabela de variáveis conferida em `config.ts`, uso com capturas existentes, colunas exportadas, regras de contato, scripts, testes, estrutura de pastas, segurança e riscos abertos, solução de problemas, limitações, versões de runtime, contribuição, créditos e licenças.
- `docs/prs/RELEASE-development-para-main.md` (preparado, não executado) e este registro.
- `PROGRESS.md`: fase 5.

## 4. Como testar
```
git clone -b docs/readme-e-release <repositório local> clean && cd clean
npm ci --ignore-scripts && npm run build && npm run lint && npm test
npm run demo   # imprime endereço e senha; login e busca por HTTP em 127.0.0.1
```

## 5. Comandos executados e saída resumida real
Em clone limpo (PowerShell, Node 24.19.0):
- `npm ci --ignore-scripts`: 0 vulnerabilidades.
- `npm run build` (inclui typecheck): ok, "built in 162ms".
- `npm run lint`: sem erros.
- `npm test`: 23 arquivos, 590 testes passando (a contagem do README).
- `npm run demo` (PORT=8791): `GET /` 200, `/api/health` ok, login com a senha impressa ok, `/api/session` com `demo: true`, busca em `https://exemplo.invalid/produto`: `completed`, 32 leads; cabeçalho do CSV com as 7 colunas na ordem.
- Mermaid: os 2 diagramas renderizaram com `@mermaid-js/mermaid-cli` 11.4.2 usando o Microsoft Edge (SVG gerado sem erro). Não conferi o visual do SVG.
- Links relativos e imagens do README: todos existem, exceto o RELEASE, criado neste PR. Nomes de scripts conferidos contra `package.json`; variáveis conferidas contra `config.ts`.
- `semgrep scan --config p/default --config p/secrets --config .semgrep --error --metrics=off`: 271 regras, 112 arquivos, 0 achados. `gitleaks dir --redact .`: no leaks found (o hook de pre-commit também passou em cada commit).

## 6. Checklist de aceite (guia, seção 4.1)
N/A: PR só de documentação, sem rotas nem código de aplicação.

## 7. Segurança e dados pessoais
Sem código, dependência nova, segredo ou dado pessoal. O `.env` e o `.env.example` não foram lidos nem alterados.

## 8. Riscos e NÃO VERIFICADO
- WSL2 (Ubuntu): comandos não executados.
- `npm run smoke` com busca real: não executado (sem chaves).
- Datas de fim de suporte do Node (24, 22, 20): de memória, marcadas NÃO VERIFICADO no README.
- Caminho de cadastro de chave no Stack Apps, e mensagem de erro de chave inválida na interface: NÃO VERIFICADO.
- Passo manual do dono: atualizar o comentário do `.env.example` (APP_PASSWORD mínimo 15).
- Licença do projeto: não escolhida (decisão do dono).

## 9. Parecer do revisor
v1: REPROVADO (4 imprecisões: R1 média, R2 a R4). Correções aplicadas na v2: R1 contato vem só do site declarado no perfil público do lead (link de post nunca é usado), R2 progresso alinhado ao `ProgressPanel`, R3 diagrama do fluxo reordenado (triagem antes da verificação e da pontuação; deduplicação e recheck por domínio depois dos contatos; renderização revalidada com mermaid-cli), R4 comportamento 400 do web search marcado como NÃO VERIFICADO (baseado na documentação).
v2: REPROVADO (R3 ainda parcial: ordem real do orquestrador é triagem barata, verificação, sinais do modelo com descarte de menor/sensível e supressão, pontuação, recheck por domínio, contatos, e-mail suprimido, dedupe). Correção aplicada no diagrama e revalidada com mermaid-cli.
v3: APROVADO (revisor-seguranca, opus, HEAD 08c2947). Sugestão BAIXA opcional: o diagrama não mostra a seta de descarte nos nós de pontuação e checagem por domínio.

## 10. Status
Mergeado em development.
