# Especificação funcional — Conselho de IAs (0.4.0)

## Conceitos
| Termo | Definição |
|---|---|
| Projeto | Espaço isolado (Inventário, Logística, Almoxarifado, Desenvolvimento, Pessoal e novos). Tem memória, arquivos, salas e política de dados próprios. |
| Sala | Agrupador de sessões dentro do projeto (ex.: "Geral", "Fornecedores"). |
| Sessão | Conversa de trabalho com limite de rodadas e de gasto. |
| Execução | Uma pergunta enviada em um modo; reúne respostas, revisões e sínteses. |
| Agente | Papel configurado no workspace (nome, função, instruções, provedor, modelo). Não é a conta da IA na plataforma original. |
| Provedor | API externa (Anthropic, OpenAI, xAI, Google, compatível). |
| Origem | `real` (modelo conectado), `demonstracao` (texto fixo rotulado, sem IA), `local` (sem IA, ex.: síntese automática). |

## Requisitos funcionais
| Nº | Requisito | Situação no MVP |
|---|---|---|
| RF01 | Modos Individual, Comparação, Conselho e Execução | Entregue |
| RF02 | Conselho: rodada independente → revisão cruzada → síntese com consensos, divergências, evidências, riscos, recomendação | Entregue |
| RF03 | Direcionar com @agente; excluir participantes; limite de rodadas (1–5) | Entregue |
| RF04 | Interromper rodada; retomar sem repetir chamadas concluídas; solicitar nova revisão | Entregue |
| RF05 | Respostas exibidas progressivamente (streaming SSE) e histórico original preservado (imutável) | Entregue |
| RF06 | Editar agentes (função, instruções, provedor, modelo, cor, ativo) e criar novos; Gemini pré-cadastrado | Entregue |
| RF07 | Adicionar provedor compatível (Chat Completions) | Entregue |
| RF08 | Projetos, salas e sessões; novos projetos | Entregue |
| RF09 | Biblioteca: TXT, MD, CSV, JSON, HTML, PDF e XLSX com texto extraído; XLS antigo fica pendente; imagens armazenadas sem texto | Entregue em 0.4.0 (extração no servidor, com limite de páginas, linhas, caracteres e tempo; falha = `extracao=erro`) |
| RF10 | Memória com fatos, regras, decisões e fontes, com data; correção e exclusão com histórico versionado | Entregue |
| RF11 | Busca textual (sem acento) e por similaridade local; o contexto do modelo usa os **trechos** mais relevantes, não o início do arquivo | Entregue a busca textual e a recuperação por trecho (0.4.0); semântica com embeddings continua na etapa 2 |
| RF12 | Política de dados por projeto × provedor (memória, documentos, histórico) | Entregue |
| RF13 | Exportar projeto completo (JSON) | Entregue |
| RF14 | Indicadores por resposta: status, origem, tempo, tokens, custo estimado e real | Entregue |
| RF15 | Limites de gasto por sessão, projeto e provedor com bloqueio prévio | Entregue |
| RF16 | Salvar decisão → memória + plano de ação (tarefas com status) | Entregue |
| RF17 | Tema claro/escuro, responsivo, português | Entregue |
| RF18 | Catálogo de integrações corporativas (somente leitura, não conectadas) | Entregue como catálogo |
| RF19 | Recuperação por trecho: o texto enviado ao modelo cabe no orçamento, vem do trecho achado pela busca e fica em `<conteudo_nao_confiavel>`, sem cruzar projetos | Entregue em 0.4.0 |
| RF20 | Documento com alerta de prompt injection: política `bloquear` (padrão) ou `alertar`, motivo visível na biblioteca e registro na auditoria | Entregue em 0.4.0; a escolha definitiva da política é do dono |

## Regras de negócio
1. Nenhuma chamada paga sem as três travas (chave no servidor, interruptor geral, autorização do provedor).
2. Agente sem conexão real: demonstração rotulada (se o modo estiver ativo) ou indisponível. Nunca se apresenta como real.
3. Agente real nunca recebe conteúdo de demonstração (nem na revisão nem na síntese).
4. Falha de um agente não interrompe os demais; a síntese informa quem não participou.
5. Mensagem finalizada não pode ser alterada (gatilho no banco).
6. Memória: exclusão é lógica; todo estado fica em `memoria_versao` (imutável).
7. Contexto enviado a um provedor respeita a política do projeto; padrão = pergunta + histórico da sessão. Documentos, quando autorizados, entram pelos trechos mais relevantes (orçamento de 16 mil caracteres), sempre dentro de `<conteudo_nao_confiavel>`.
8. Documento com alerta de prompt injection não é enviado enquanto `CONSELHO_POLITICA_INJECAO` não for `alertar` (padrão: bloquear). O arquivo continua na biblioteca, com o motivo visível.
9. Decisão salva registra a origem da síntese (real, demonstração ou sem IA).
10. Tarefas nascem "propostas"; o sistema não executa ações externas.

## API (resumo)
Autenticação: `POST /api/login`, `POST /api/logout`, `GET /api/sessao-usuario`. Mutações exigem cabeçalho `X-Conselho: 1`.

| Recurso | Rotas |
|---|---|
| Estado | `GET /api/estado` |
| Projetos/salas/sessões | `GET/POST /api/projetos`, `PATCH /api/projetos/:id`, `GET/POST /api/projetos/:id/salas`, `GET/POST /api/salas/:id/sessoes`, `GET/PATCH /api/sessoes/:id` |
| Conversa | `POST /api/sessoes/:id/perguntas` `{texto, modo, excluir[], agente, limite_rodadas}`, `GET /api/execucoes/:id/eventos` (SSE), `POST /api/execucoes/:id/{cancelar,retomar,revisar}` |
| Agentes/provedores | `GET/POST /api/agentes`, `PUT /api/agentes/:id`, `GET/POST /api/provedores`, `PUT /api/provedores/:id`, `PUT /api/provedores/:id/precos` |
| Memória | `GET/POST /api/projetos/:id/memorias`, `PUT/DELETE /api/memorias/:id`, `POST /api/memorias/:id/restaurar`, `GET /api/memorias/:id/versoes` |
| Arquivos | `GET/POST /api/projetos/:id/documentos`, `DELETE /api/documentos/:id`, `GET /api/documentos/:id/{texto,arquivo}` |
| Busca/política | `GET /api/projetos/:id/busca?q=&metodo=textual|similaridade`, `GET/PUT /api/projetos/:id/compartilhamento` |
| Decisões | `POST /api/sinteses/:id/decisao`, `GET /api/projetos/:id/decisoes`, `PATCH /api/tarefas/:id` |
| Outros | `GET /api/projetos/:id/exportar`, `GET /api/auditoria`, `GET /api/integracoes` |

Eventos SSE: `execucao`, `etapa`, `mensagem`, `delta`, `mensagem_fim`, `sintese`, `fim`.
