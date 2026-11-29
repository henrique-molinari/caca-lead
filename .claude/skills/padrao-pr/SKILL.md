---
name: padrao-pr
description: Fluxo e formato de PR do Caça-Lead. Use ao abrir, revisar ou mergear um PR.
---
Fluxo: branch a partir de `development` (`feat|fix|chore|docs/slug`) → commits pequenos (Conventional Commits, PT) → suíte completa → registrar `docs/prs/PR-NNN-slug.md` pelo formato de `docs/PADRAO-PR.md` → agente `revisor-seguranca` emite APROVADO/REPROVADO → corrigir → `git merge --no-ff` em `development`. Nunca commit ou push na `main`; push só se `origin` já existir e o pedido atual autorizar. Sem `--no-verify`. Saída de comandos no PR é a real.
