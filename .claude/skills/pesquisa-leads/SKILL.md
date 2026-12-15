---
name: pesquisa-leads
description: Método de busca de leads do Caça-Lead (portado de first-customer-finder, MIT) e regras de campos e privacidade. Use ao mexer no motor de busca, verificação, pontuação ou exportação.
---
# Pesquisa de leads
1. Entender o produto (GitHub: API oficial; site: home, preços, sobre). Um ICP principal e um adjacente, marcando o inferido.
2. Cinco ângulos em paralelo com limite: demanda explícita, dor, gambiarra/processo manual, troca/insatisfação, momento. Consultas em PT e EN.
3. Fontes = conectores com a mesma interface: web search (API Claude), GitHub, Hacker News (Algolia), Stack Exchange. Sem Reddit; sem raspar LinkedIn/Instagram/Facebook/X.
4. Verificar em CÓDIGO: obter a fonte, confirmar autor e trecho (espaços normalizados), registrar URL, tipo, data. Falhou = descarta.
5. Nota 0–5 em dor, aderência, momento, alcance, evidência. Score = dor/5×25 + aderência/5×25 + momento/5×20 + alcance/5×15 + evidência/5×15. Entra com ≥50 e um sinal citado de dor, demanda ou momento. Excluir dono/mantenedor do produto e robôs.
6. Deduplicar por (plataforma, usuário) ou domínio; ordenar por score.
7. Rodadas até o limite (200 leads, 60 buscas web, 20 min); janelas 12 e 24 meses reduzem momento; pare após 2 rodadas sem lead novo. Menos de 20 = "incompleta".
8. Falha de fonte não derruba a busca; respeitar espera indicada.
Campos (nesta ordem): nome/username | rede social | post (link) | email | telefone | endereço | localização. Contato (email/telefone/endereço) só publicado no site da organização ou no site profissional ligado por link explícito da fonte, extraído por código (mailto, tel, JSON-LD, página de contato). Nunca pelo modelo, nunca do GitHub/commits, nunca endereço residencial. Vazio é resultado correto. Localização só se declarada publicamente.
