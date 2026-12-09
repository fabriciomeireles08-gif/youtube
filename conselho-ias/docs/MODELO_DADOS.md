# Modelo de dados

Esquema em `src/migrations/` (001 e as migrações 002 a 004). Mudança de esquema só por nova migração numerada.

```
projeto 1─N sala 1─N sessao 1─N execucao 1─N mensagem
                                    └──1─N sintese ──0─N decisao 1─N tarefa
projeto 1─N memoria 1─N memoria_versao (imutável)
projeto 1─N documento 1─N documento_trecho
projeto N─N provedor  (compartilhamento: enviar_memoria, enviar_documentos, enviar_historico)
provedor 1─N agente ; provedor 1─N modelo_preco
auditoria (imutável) ; busca (índice FTS5) ; configuracao ; sessao_login
```

| Tabela | Finalidade | Regras no banco |
|---|---|---|
| `projeto` | Projetos e limite de gasto (mensal) | nome único |
| `sala`, `sessao` | Organização das conversas; sessão tem limite de rodadas (1–5) e de gasto | CHECK de rodadas |
| `provedor` | API externa; guarda só o NOME da variável da chave, autorização e limite | tipo restrito |
| `modelo_preco` | Preço por modelo com fonte, data de consulta, **vigência** (`vigente_de`/`vigente_ate`), tarifa de prompt longo (`limiar_entrada_tokens`, `*_longa_usd_mtok`) e `confianca` (migração 003) | preços ≥ 0; chave (provedor, modelo, vigente_de) |
| `login_tentativa` | Contador persistente de falhas de login por origem (migração 003) | — |
| `agente` | Papel configurado (função, instruções, provedor, modelo) | uma única coordenadora (índice único parcial) |
| `execucao` | Pergunta + modo + participantes + status | status restrito |
| `mensagem` | Pergunta, resposta, revisão ou síntese, com origem, status, tokens, custo estimado e real, tempo | chave de idempotência única (comparada por igualdade exata); identidade imutável sempre, nenhuma coluna muda após finalizar e sem DELETE (migração 002) |
| `sintese` | Consensos, divergências, evidências, riscos, recomendação (JSON) e origem | — |
| `decisao`, `tarefa` | Decisão final e plano de ação | status de tarefa restrito |
| `memoria`, `memoria_versao` | Fatos/regras/decisões/fontes com data; histórico completo | histórico sem UPDATE/DELETE (gatilhos) |
| `documento` | Arquivo (por SHA-256), texto extraído, `extracao` (`ok`, `sem_texto`, `pendente`, `erro`), `extracao_detalhe` e alertas de injeção (migração 004) | `extracao` restrito por CHECK |
| `documento_trecho` | Pedaço do texto usado na busca e no contexto do modelo (migração 004) | único por documento + ordem; some quando o documento é excluído da biblioteca |
| `compartilhamento` | Política de dados por projeto × provedor | — |
| `auditoria` | Login, autorizações, chamadas reais, alterações | sem UPDATE/DELETE (gatilhos) |

Preparação para colaboração futura: incluir `usuario`, `papel` e `projeto_membro`, e a coluna `criado_por` nas tabelas de conteúdo (etapa 4). Toda consulta já é filtrada por projeto, o que facilita aplicar permissão por projeto.
