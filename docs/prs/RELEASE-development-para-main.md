# RELEASE: promoção de `development` para `main` (PREPARADO, NÃO EXECUTADO)

Este documento prepara a promoção. **Nenhum merge foi feito pelo agente.** Só o humano promove `development` para `main` (regra do `CLAUDE.md`).

## 1. O que entra
Tudo o que está em `development` e ainda não está em `main` (a `main` tem só o commit inicial): monorepo TypeScript (servidor Fastify, front React/Vite, pacote `shared`), motor de busca com quatro fontes e verificação em código, exportação CSV/XLSX, cliente anti-SSRF, modo de demonstração, privacidade e supressão, auditoria de segurança com correções, e o README completo (PR-008, ainda por mergear em `development`).

## 2. PRs incluídos
| PR | Registro | Tema | Estado |
|---|---|---|---|
| PR-001 | `docs/prs/PR-001-preparacao.md` | Preparação: padrão de PR, agentes, skills, kit de segurança | Mergeado (d07f322) |
| PR-002 | `docs/prs/PR-002-fundacao.md` | Fundação: config, auth, servidor protegido, safe-fetch | Mergeado (5431457) |
| PR-003 | `docs/prs/PR-003-motor-nucleo.md` | Núcleo do motor: verificação, pontuação, contatos, conectores | Mergeado (980f1c7) |
| PR-004 | `docs/prs/PR-004-interface.md` | Interface React em português | Mergeado (98ea70d) |
| PR-005 | `docs/prs/PR-005-motor-orquestracao.md` | Orquestração, rotas, exportação, smoke, demo | Mergeado (37717a3) |
| PR-006 | `docs/prs/PR-006-privacidade-endurecimento.md` | Privacidade, supressão, endurecimento da autoria | Mergeado (55c40f6) |
| PR-007 | `docs/prs/PR-007-achados-auditoria.md` | Correção dos achados da auditoria | Mergeado (5c60a85) |
| PR-008 | `docs/prs/PR-008-readme-e-release.md` | README e este roteiro | Parecer pendente; branch `docs/readme-e-release` |

## 3. Estado dos achados (SECURITY-REPORT.md, 2026-11-29)
- 0 críticas, 0 altas.
- Corrigidos (6): MM-DATA-03-1, MM-API-08-1, MM-AUTHN-03-1, MM-LOG-01-1, MM-IA-07-1, MM-AUTHN-02-1.
- Abertos (6): MM-IA-08-1 (média, decisão do dono), MM-AGT-01-1 (média, exceção EXC-001 até 2026-12-29), MM-CRY-01-1 e MM-WEB-08-1 (baixas, decisão do dono), MM-SUP-06-1 e MM-GIT-08-1 (baixas).
- Decisões do dono pendentes: MM-IA-08-1 (opções a, b, c), MM-CRY-01-1 (disco cifrado ou exceção), MM-WEB-08-1 (exceção ou manter a mitigação).
- Licença do projeto: ainda não definida (o README informa isso).
- Passo manual: atualizar o comentário do `.env.example` (APP_PASSWORD, mínimo 15).
- Não verificado: busca real (`npm run smoke` com chaves), gzip do Stack Exchange e qualificadores do GitHub contra API real, WSL2, parecer jurídico da LGPD.

## 4. Checklist pré-promoção (todos desmarcados: dependem do humano)
- [ ] Criar o remoto no GitHub (privado) e enviar `development`
- [ ] CI no remoto verde (segredos, SAST, dependências, workflows em `.github/workflows/security.yml`)
- [ ] Branch protection em `main` e `development` (PR com aprovação e checks obrigatórios)
- [ ] CODEOWNERS efetivo (exigir revisão de code owners)
- [ ] Secret scanning, push protection e Dependabot alerts ativos
- [ ] Revisão humana do diff completo e do parecer do PR-008
- [ ] `npm run smoke -- <url>` com chaves reais e amostra de 10 links conferida à mão
- [ ] Teto de gasto e alerta na chave da Anthropic
- [ ] Decisões do dono (MM-IA-08-1, MM-CRY-01-1, MM-WEB-08-1) registradas; EXC-001 renovada ou encerrada
- [ ] Licença escolhida pelo dono
- [ ] Comentário do `.env.example` atualizado
- [ ] Revisão jurídica de `docs/PRIVACIDADE.md`

## 5. Comandos sugeridos (para o humano; não executados)
```powershell
# 1. Garantir que development está limpo e verde
git switch development
git merge --no-ff docs/readme-e-release   # depois do parecer do PR-008
npm ci --ignore-scripts; npm run build; npm run lint; npm test

# 2. Com o remoto criado e a proteção configurada, abra o PR de promoção
git push -u origin development
gh pr create --base main --head development --title "chore(release): promove development para main" --body-file docs/prs/RELEASE-development-para-main.md

# 3. Após aprovação humana e CI verde, faça o merge pela interface do GitHub
```
