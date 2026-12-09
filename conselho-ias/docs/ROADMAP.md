# Roadmap — integrações corporativas e colaboração

O que a versão 0.4.0 já faz no núcleo, e o que continua fora:

| Item | Situação em 0.4.0 |
|---|---|
| Extração de PDF e de Excel `.xlsx` (CSV já era texto) | Feito, com teto de páginas, linhas e tempo. `.xls` antigo segue pendente |
| Enviar ao modelo o trecho achado pela busca, não o início do arquivo | Feito, via FTS5, isolado por projeto e com orçamento de contexto |
| Bloquear documento com alerta de prompt injection | Feito; padrão `bloquear` até o dono decidir (`alertar` é a alternativa no `.env`) |
| Busca semântica (sinônimos, embeddings, pgvector) | Não feito. A similaridade de hoje é local, por grafia |
| PostgreSQL, fila, MCP, Entra ID, Power BI | Não feito. Tabela abaixo |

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

Busca semântica (ainda não feita): embeddings de um provedor autorizado (ou modelo local), armazenados em `pgvector`, com reindexação incremental e marcação do provedor usado (os textos enviados para gerar embeddings seguem a mesma política de dados do projeto). A recuperação por trecho do 0.4.0 continua valendo como camada textual, sem chamada de embedding.
