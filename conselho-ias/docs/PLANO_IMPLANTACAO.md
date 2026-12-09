# Plano de implantação

## Etapas

| Etapa | Objetivo | Entregas | Critério de saída | Prazo estimado (hipótese) |
|---|---|---|---|---|
| 0 — MVP (concluída) | Validar o fluxo do Conselho sem custo | Orquestrador, memória, arquivos, busca, limites, interface, 26 testes | Fluxo completo em demonstração, sem erro | — |
| 1 — Ativação controlada | Primeiras chamadas reais com gasto travado | Chaves no `.env`, preços conferidos, limites (ex.: US$ 2/sessão, US$ 20/projeto, US$ 30/provedor), autorização de 1 provedor por vez | 10 perguntas reais com custo real ≤ estimativa e sem erro de integração | 1 semana |
| 2 — Conhecimento | Usar documentos de verdade | Extração de PDF/xlsx e citação do trecho (feitas na 0.4.0). Falta a busca semântica com embeddings | Busca encontra sinônimos; resposta de modelo real cita a fonte | 2–3 semanas |
| 3 — Operação segura | Acesso fora do PC, robustez | PostgreSQL + pgvector, pg-boss, HTTPS com proxy, backup diário cifrado, 2º fator (TOTP/passkey) | Restauração de backup testada; acesso remoto com HTTPS | 3–4 semanas |
| 4 — Integrações e colaboração | Dados corporativos e equipe | MCP somente leitura (Almoxarifado, WPMS, Sankhya, SharePoint, pendências), usuários/perfis/permissões, Codex com aprovação por ação | Cada integração aprovada formalmente, com escopo mínimo e auditoria | contínuo |

## Etapa 1 — passo a passo da ativação
1. Criar chave de API em cada console (Anthropic, OpenAI, xAI, Google) com **limite de gasto mensal configurado no próprio console** (primeira linha de defesa).
2. Colocar as chaves no `.env` do servidor (nunca no navegador).
3. Conferir a tabela de preços em Integrações → Preços (fonte e data estão registradas).
4. Definir limites: provedor, projeto e sessão.
5. Definir a política de dados do projeto (padrão: só pergunta e histórico).
6. `CONSELHO_PERMITIR_CHAMADAS_PAGAS=sim` e reiniciar.
7. Autorizar **um** provedor (digitar AUTORIZO). Testar no modo Individual. Depois os demais.
8. Acompanhar o gasto real por sessão e a auditoria.

## Indicadores sugeridos
| Indicador | Fórmula | Meta inicial (hipótese) |
|---|---|---|
| Custo médio por pergunta ao Conselho | Σ custo real ÷ nº de execuções Conselho | ≤ US$ 0,40 |
| Desvio de estimativa | (custo real − estimado) ÷ estimado | estimado ≥ real em 95% dos casos |
| Taxa de falha por provedor | mensagens com erro ÷ chamadas reais | < 3% |
| Tempo até a síntese (p90) | fim da síntese − início da execução | < 90 s |
| Decisões com plano de ação | decisões com ≥ 1 tarefa ÷ decisões | ≥ 80% |
| Tarefas concluídas no prazo | concluídas até o prazo ÷ tarefas com prazo | ≥ 70% |

Dashboard sugerido (Power BI ou tela própria na etapa 3): custo por provedor/projeto/semana, falhas por tipo de erro, tempo por agente, decisões e tarefas por status. Fonte: exportação JSON ou leitura direta do banco (somente leitura).

## Riscos
| Risco | Impacto | Mitigação |
|---|---|---|
| Gasto inesperado | Financeiro | 3 travas + limites em 3 níveis + limite no console do provedor |
| Vazamento de dado corporativo para provedor | Confidencialidade/LGPD | Política por projeto × provedor (padrão restrito), revisão antes de ativar memória/documentos |
| Prompt injection em documento | Resposta manipulada | Conteúdo rotulado como não confiável, alerta na tela, política padrão bloqueia o envio, agentes sem ferramentas de ação |
| Mudança de API/modelo/preço dos provedores | Falha ou custo errado | Adaptadores isolados, SDKs oficiais com versão travada, preço com fonte e data |
| Dependência de um único PC | Disponibilidade | Etapa 3 (Postgres, backup, hospedagem) |
| Excesso de confiança na síntese | Decisão ruim | Evidências com "verificar?", decisão sempre aprovada e editada pelo usuário |
