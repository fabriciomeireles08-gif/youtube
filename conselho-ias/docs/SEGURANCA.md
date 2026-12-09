# Segurança

| Ameaça | Controle | Onde |
|---|---|---|
| Chave de API exposta | Só em variável de ambiente; banco guarda o nome da variável; API devolve apenas "configurada: sim/não"; redação de padrões de chave em erros e auditoria | `registro.ts`, `configuracao.ts`, `redacao.ts` |
| Chave enviada a destino indevido (exfiltração) | Allow-list fechada, validada no cadastro **e a cada uso**: provedor nativo só com a própria variável (ex.: `ANTHROPIC_API_KEY`) e URL oficial; provedor compatível só com variável `CONSELHO_COMPAT_*` (única por provedor), HTTPS, porta padrão, sem credenciais na URL, sem localhost/IP/nome interno e só em hosts conhecidos ou liberados pelo dono em `CONSELHO_HOSTS_COMPATIVEIS`. Configuração fora da regra deixa o provedor **indisponível** | `politica.ts`, `registro.ts`, `configuracao.ts` |
| Chamada paga acidental | 3 travas (chave, interruptor geral, autorização digitando AUTORIZO); limites por sessão/projeto/provedor checados antes da chamada; modelo sem preço é bloqueado | `registro.ts`, `orcamento.ts`, `conselho.ts` |
| Cobrança duplicada | Chave de idempotência por chamada; retomar reaproveita o concluído | `conselho.ts` |
| Acesso indevido | Senha scrypt (mín. 12), cookie HttpOnly/SameSite=Strict, 12 h de validade e 2 h de inatividade, bloqueio após 5 falhas, servidor em 127.0.0.1 por padrão | `auth.ts`, `.env.example` |
| CSRF | Cabeçalho `X-Conselho` obrigatório em mutações + conferência de `Origin` | `app.ts` |
| XSS | CSP sem inline; todo texto de modelo é escapado antes do markdown mínimo | `app.ts`, `public/marcacao.js` |
| Prompt injection | Conteúdo externo em `<conteudo_nao_confiavel>`, delimitadores neutralizados, regra de segurança no prompt de sistema, detector com alerta, agentes sem ferramentas | `injecao.ts`, `contexto.ts` |
| Mistura entre projetos | Toda consulta de contexto filtrada por projeto; política por projeto × provedor | `contexto.ts` |
| Adulteração de histórico | Gatilhos: (a) identidade da mensagem (autor, agente, provedor, modelo, origem, chave de idempotência) nunca muda; (b) mensagem finalizada não aceita nenhum UPDATE; (c) mensagem e síntese nunca são excluídas; (d) síntese é imutável; (e) versões de memória e auditoria são imutáveis. `recursive_triggers=ON` impede burlar com `INSERT OR REPLACE`. Correção = registro novo | migrações 001 e 002, `db.ts` |
| Upload malicioso | Lista de extensões, conferência de assinatura do arquivo, limite de tamanho, download sempre como anexo | `documentos.ts`, `app.ts` |
| Path traversal | Arquivos estáticos resolvidos dentro de `public/`; arquivos enviados salvos pelo hash | `app.ts` |

**Limites reais da imutabilidade (leia antes de confiar):** os gatilhos protegem contra a aplicação e contra SQL comum, mas **não** contra quem tem acesso ao arquivo `.db` (pode derrubar os gatilhos, editar o arquivo ou apagá-lo). Não há assinatura nem encadeamento por hash dos registros: uma adulteração direta no arquivo só seria detectável comparando com um backup externo. A restrição de destino não valida a resolução de DNS no momento da chamada (um host permitido que passe a apontar para IP interno não é detectado) nem cobre redirecionamentos do servidor de destino.

Pendências conhecidas (etapa 3): HTTPS próprio, segundo fator, cifra do banco em repouso, backup cifrado, limite de taxa geral da API.
