---
name: seguranca-mm
description: Controles do guia MM-DEV aplicáveis ao Caça-Lead, com a seção do guia. Use antes de criar rota, cliente HTTP, chamada ao modelo, exportação ou dependência.
---
Guia: `../kit-seguranca/documentos-em-markdown/Mandatorio-Master-1-Desenvolvimento-e-GitHub.md` (leia só a seção).
- AUTHN-02/03/06 (§3.6): senha em tempo constante, limite de tentativas, cookie HttpOnly+SameSite=Strict.
- AUTHZ-01 (§3.7): negar por padrão; usuário único, perfis/dono = N/A com justificativa.
- API-01/02/03/08 (§3.10): Zod estrito, limites, SSRF (cliente único), consumo de APIs/SSE.
- INJ-01/05 (§3.8): SQL parametrizado; neutralizar fórmulas em CSV/XLSX.
- WEB-01/02/03 (§3.9): sem HTML cru, CSP, cabeçalhos.
- IA-01/02/04/07/11 (§3.17): chave só no servidor, conteúdo externo como dado, sem ferramentas além da busca, teto de gasto, saída validada.
- SUP-01..05 (§3.5): lockfile, scripts bloqueados, quarentena, dependência registrada.
- ERR/LOG (§3.14): sem stack nem dado pessoal em erro/log. DATA-01/02 (§3.12): minimização, dados sintéticos.
- Aceite de rota: §4.1. Relatório: §8.
