# Roadmap — integrações corporativas e colaboração

Princípio: **somente leitura, escopo mínimo, autorização explícita e auditada**. Nenhuma integração escreve em sistema corporativo sem uma decisão formal específica.

| Integração | Mecanismo recomendado | Dados | Pré-requisitos |
|---|---|---|---|
| MCP (base) | Cliente MCP no servidor, lista de ferramentas permitidas por projeto | Ferramentas de leitura | Revisão de cada servidor MCP |
| Sistema de Almoxarifado Fio Forte | MCP `almox-saldo` (já existe, somente leitura) ou API do sistema | Saldos, necessidades, requisições | Usuário técnico de consulta |
| WPMS | Visão SQL de leitura em réplica, exposta via MCP | Movimentações, indicadores | Aprovação da TI; credencial só de leitura |
| Sankhya | API oficial com usuário técnico de consulta | Pedidos, notas, estoques | Contrato/licença de API |
| SharePoint / M365 | Microsoft Graph, permissão restrita a sites (`Sites.Selected`) | Documentos de procedimentos | Registro de aplicativo no Entra ID |
| Painel de pendências | API ou planilha publicada, via MCP | Pendências abertas | Definição da fonte oficial |
| Codex (agente de código) | Mecanismo oficial da OpenAI disponível na época (SDK/servidor MCP do Codex) em sandbox | Repositórios autorizados | Aprovação humana por ação; sem segredo no sandbox |

Etapas de colaboração: usuários e papéis (dono, editor, leitor), membros por projeto, autoria em mensagens/memórias, entrada corporativa Microsoft (mesmo padrão do sistema de Almoxarifado), trilha de auditoria por usuário.

Busca semântica: embeddings de um provedor autorizado (ou modelo local), armazenados em `pgvector`, com reindexação incremental e marcação do provedor usado (os textos enviados para gerar embeddings seguem a mesma política de dados do projeto).
