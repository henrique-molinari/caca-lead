# Padrão de Pull Request

Todo PR segue esta estrutura (idêntica a `.github/PULL_REQUEST_TEMPLATE.md`). Cada PR também é registrado em `docs/prs/PR-NNN-slug.md`.

## Título
`tipo(escopo): resumo` — tipos: feat, fix, chore, docs, test, refactor, security.

## 1. Branch e base
- Branch: `<tipo>/<slug>` (criada a partir de `development`)
- Base: `development`

## 2. O quê e por quê
Uma a três frases: o problema e o objetivo.

## 3. Mudanças
Lista curta dos arquivos/módulos alterados e do comportamento novo.

## 4. Como testar
Passos copiáveis para reproduzir a verificação.

## 5. Comandos executados e saída resumida real
Comando, resultado e contagens reais (testes, scanners). Nada inventado; o que não rodou vira NÃO VERIFICADO.

## 6. Checklist de aceite (guia, seção 4.1)
- [ ] Autenticação e autorização (função e dono), negando por padrão
- [ ] Esquema de entrada estrito e DTO de saída
- [ ] Consulta parametrizada; saída codificada
- [ ] Limite de requisições e de tamanho
- [ ] Erro falha fechado; evento registrado sem dado sensível
- [ ] Teste de permissão negada e de entrada inválida

(Itens que não se aplicam: marcar "N/A" com justificativa.)

## 7. Segurança e dados pessoais
Superfícies novas, dados pessoais tocados, dependências adicionadas (com motivo em `docs/DEPENDENCIAS.md`), segredos (nenhum no diff).

## 8. Riscos e NÃO VERIFICADO
Riscos residuais e o que não pôde ser verificado, com os passos manuais.

## 9. Parecer do revisor
APROVADO ou REPROVADO, com achados (ID, severidade, local) e como foram tratados. O revisor lê o diff e não edita o código revisado.

## 10. Status
Rascunho | Em revisão | Aprovado | Mergeado em `development` (hash).
