# Caça-Lead

Aplicação web local que, a partir da URL de um site ou de um repositório público do GitHub, busca leads que demonstraram publicamente precisar do produto, com exportação em CSV e XLSX.

> README completo em construção; será finalizado na fase 5 da primeira rodada.

## Desenvolvimento
- Node 24 e npm 11. `npm ci --ignore-scripts`, depois `npm run typecheck && npm run lint && npm test`.
- Git Bash no Windows: se o `vitest` falhar com "failed to find the current suite", o diretório atual está com a letra do drive em minúscula (`c:\...`), o que faz o vitest carregar o mesmo módulo duas vezes. Entre na pasta com `cd "C:/..."` (letra maiúscula) ou rode no PowerShell.
