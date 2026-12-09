# Segurança

| Ameaça | Controle | Onde |
|---|---|---|
| Chave de API exposta | Só em variável de ambiente; banco guarda o nome da variável; API devolve apenas "configurada: sim/não"; redação de padrões de chave em erros e auditoria | `registro.ts`, `configuracao.ts`, `redacao.ts` |
| Chamada paga acidental | 3 travas (chave, interruptor geral, autorização digitando AUTORIZO); limites por sessão/projeto/provedor checados antes da chamada; modelo sem preço é bloqueado | `registro.ts`, `orcamento.ts`, `conselho.ts` |
| Cobrança duplicada | Chave de idempotência por chamada; retomar reaproveita o concluído | `conselho.ts` |
| Acesso indevido | Senha scrypt (mín. 12), cookie HttpOnly/SameSite=Strict, 12 h de validade e 2 h de inatividade, bloqueio após 5 falhas, servidor em 127.0.0.1 por padrão | `auth.ts`, `.env.example` |
| CSRF | Cabeçalho `X-Conselho` obrigatório em mutações + conferência de `Origin` | `app.ts` |
| XSS | CSP sem inline; todo texto de modelo é escapado antes do markdown mínimo | `app.ts`, `public/marcacao.js` |
| Prompt injection | Conteúdo externo em `<conteudo_nao_confiavel>`, delimitadores neutralizados, regra de segurança no prompt de sistema, detector com alerta, agentes sem ferramentas | `injecao.ts`, `contexto.ts` |
| Mistura entre projetos | Toda consulta de contexto filtrada por projeto; política por projeto × provedor | `contexto.ts` |
| Adulteração de histórico | Gatilhos impedem alterar mensagem finalizada, versões de memória e auditoria | migração 001 |
| Upload malicioso | Lista de extensões, conferência de assinatura do arquivo, limite de tamanho, download sempre como anexo | `documentos.ts`, `app.ts` |
| Path traversal | Arquivos estáticos resolvidos dentro de `public/`; arquivos enviados salvos pelo hash | `app.ts` |

Pendências conhecidas (etapa 3): HTTPS próprio, segundo fator, cifra do banco em repouso, backup cifrado, limite de taxa geral da API.
