# Arquitetura — Conselho de IAs

## 1. Resumo executivo

O Conselho de IAs é um workspace web privado em que vários modelos de IA trabalham sobre a mesma pergunta, com contexto autorizado, revisão cruzada e síntese de uma coordenadora (Eva). A solução foi construída em duas camadas de decisão:

| Camada | MVP (entregue) | Alvo de produção (etapas 2–4) |
|---|---|---|
| Linguagem | TypeScript executado direto pelo Node.js 22.18–24 (sem etapa de build) | TypeScript com `tsc --noEmit` no CI |
| Backend | Node.js `http` + módulos de domínio desacoplados | Mesmo núcleo; Fastify/Hono se a API crescer |
| Banco | SQLite nativo (`node:sqlite`) + FTS5 | PostgreSQL 16 + `pgvector` + `tsvector` |
| Fila | Orquestrador em processo com idempotência e retomada | `pg-boss` (fila sobre o próprio Postgres) |
| Arquivos | Disco local por hash SHA-256 | Armazenamento de objetos (S3/Azure Blob/R2) |
| Interface | HTML/CSS/JS sem framework, CSP estrita | Pode migrar para React/Next.js quando houver colaboradores |
| Provedores | SDKs oficiais: `@anthropic-ai/sdk`, `openai` (OpenAI e xAI), `@google/genai` | Mesmos + MCP |

**Por que não começar em Next.js + Postgres?** Para um único usuário, o custo de infraestrutura e de operação de Postgres, fila e build de frontend não se paga na fase de validação. O MVP roda num notebook com `npm start`, sem servidor de banco. A migração para Postgres é planejada (seção 7), e as regras críticas (idempotência, imutabilidade, limites) já estão no formato que será portado.

## 2. Componentes

```
public/ (interface)            src/http/app.ts (rotas, sessão, CSRF, SSE)
   │  fetch + EventSource              │
   ▼                                   ▼
┌──────────────────────── src/orquestracao ────────────────────────┐
│ conselho.ts  Orquestrador: modos, rodadas, idempotência, retomada │
│ contexto.ts  prompt do agente, contexto do projeto, síntese       │
│ demonstracao.ts  conteúdo de demonstração rotulado (sem IA)       │
└───────────────┬───────────────────────────────┬───────────────────┘
                │                               │
      src/dominio/*                     src/provedores/*
  workspace, memoria, documentos,     tipos.ts (interface comum)
  busca, configuracao, orcamento,     anthropic.ts · openai.ts (OpenAI/xAI/compatível)
  decisoes, semente                   gemini.ts · registro.ts (3 travas de custo)
                │
          src/db.ts (SQLite, migrações, transação) · src/seguranca/* (auth, auditoria, redação, injeção)
```

Cada módulo de domínio só conhece o banco e as regras do próprio assunto. Provedores conhecem só a interface `Adaptador` (`gerar()` com streaming, tokens e erro classificado). Trocar de fornecedor é trocar o adaptador, sem tocar no orquestrador.

## 3. Fluxo multiagente (modo Conselho)

```
Usuário envia pergunta (com @menções e exclusões opcionais)
        │
        ▼
[Registro] execução + mensagem "pergunta" (imutável)
        │
        ▼
Rodada 1 — respostas independentes, EM PARALELO
  para cada agente participante:
    situação do provedor? ── indisponível ──► mensagem "indisponível" (não bloqueia os demais)
          │ demonstração ──► texto rotulado "DEMONSTRAÇÃO", origem = demonstracao
          │ real
          ▼
    monta contexto do projeto conforme a política (memória? documentos? histórico?)
    estima custo ──► passa dos limites (sessão/projeto/provedor)? ──► "bloqueada"
          ▼
    chamada com streaming ──► deltas via SSE ──► conclusão com tokens e custo real
        │
        ▼  (se ≥ 2 respostas concluídas e limite de rodadas ≥ 2)
Rodada 2 — revisão cruzada, EM PARALELO
  cada agente recebe a própria resposta + a dos outros (como conteúdo não confiável)
  agente REAL só recebe respostas REAIS (demonstração nunca contamina análise real)
  saída: concordâncias, discordâncias, erros, evidências, posição revisada
        │
        ▼
Síntese — Eva (coordenadora)
  real (com respostas reais) ─► JSON: consensos, divergências por agente, evidências, riscos, recomendação
  demonstração ─► quadro de exemplo rotulado
  indisponível ─► "síntese automática sem IA" (só organiza; não conclui nada)
        │
        ▼
Usuário: Solicitar revisão (nova rodada, até o limite) · Interromper · Retomar
        │
        ▼
Salvar decisão ─► memória "decisão" do projeto + plano de ação (tarefas "propostas")
```

Modos Individual e Comparação usam só a rodada 1 (um agente, ou vários em paralelo, sem síntese). O modo Execução mostra decisões e planos de ação; nada é executado fora do sistema.

## 4. Garantias de projeto (critérios de aceite)

| Critério | Como é garantido | Teste |
|---|---|---|
| Respostas independentes dos modelos conectados | Rodada 1 em `Promise.allSettled`, sem contexto de outros agentes | `orquestracao.test.ts` (Conselho real) |
| Revisão cruzada identificável | Etapa `revisao`, rodada 2+, outros agentes em blocos rotulados `resposta de X` | idem |
| Síntese fundamentada | Saída estruturada (consensos, divergências por agente, evidências) | idem |
| Registro persistente | Toda mensagem gravada; finalizada é imutável (gatilho no banco) | "Mensagem finalizada é imutável" |
| Indicação de divergências | Tabela de divergências com posição de cada agente | interface + teste |
| Modelo indisponível não impede os demais | Erro isolado por agente; revisão segue com quem concluiu | "modelo indisponível não impede" |
| Nenhuma resposta simulada como real | `origem` em toda mensagem e síntese; rótulo fixo no texto; demonstração nunca entra em contexto real | "Conteúdo de demonstração nunca entra…" |
| Sem cobrança duplicada | Chave de idempotência `e{exec}:r{rodada}:{etapa}:{agente}`; retomar reaproveita o concluído | "Interromper e retomar" |

## 5. Interface comum de provedores

```ts
interface Adaptador { tipo: string; gerar(p: PedidoModelo): Promise<RespostaModelo> }
// PedidoModelo: modelo, sistema, mensagens, maxTokensSaida, sinal (AbortSignal), aoTexto(delta)
// RespostaModelo: texto, tokensEntrada?, tokensSaida?, aviso?
// ErroProvedor.tipo: autenticacao | limite | contexto | tempo_esgotado | cancelado | rede | recusa | outro
```

| Provedor | SDK / API | Observações |
|---|---|---|
| Anthropic | `@anthropic-ai/sdk`, Messages API com streaming | `maxRetries: 0`; fallback server-side **desativado** (outro modelo responderia fora do preço/teto); esforço `medium` explícito nos modelos 5.x |
| OpenAI | `openai`, Responses API com streaming | `maxRetries: 0`; GPT e Codex são agentes sobre a mesma conta |
| xAI | `openai` com `baseURL https://api.x.ai/v1`, Responses API | Confiança média na compatibilidade total da Responses API do xAI; validar na etapa de ativação |
| Gemini | `@google/genai`, `generateContentStream` | Agente inativo por padrão; 1 tentativa e sem continuação automática; raciocínio cobrado como saída |
| Compatível | `openai`, Chat Completions | Outros fornecedores compatíveis em hosts HTTPS da allow-list (ver SEGURANCA.md). Modelos locais (localhost/IP) são recusados por segurança |

**Codex:** no MVP, "Codex" é um agente do workspace que usa a API da OpenAI com o modelo `gpt-5.3-codex`. Integração com o **Codex CLI/agente** (execução de código em sandbox) foi avaliada e fica para a etapa 4, pelo mecanismo oficial disponível na época (SDK/servidor MCP do Codex), sempre com aprovação humana por ação. Não há acesso automático às memórias ou ferramentas das assinaturas ChatGPT/Claude.ai/Grok.

## 6. Segurança (resumo; detalhes em SEGURANCA.md)

- Chaves só em variáveis de ambiente do servidor; nunca no banco, na tela, nos logs ou na auditoria (redação automática de padrões de chave).
- Três travas antes de qualquer chamada paga: chave + `CONSELHO_PERMITIR_CHAMADAS_PAGAS=sim` + autorização por provedor (digitando AUTORIZO, auditada).
- Sessão por cookie `HttpOnly`/`SameSite=Strict`, senha com scrypt, bloqueio após 5 tentativas (persistido; por cliente atrás de proxy configurado), expiração por inatividade.
- CSRF: cabeçalho próprio obrigatório + conferência de origem. CSP sem scripts/estilos inline.
- Prompt injection: conteúdo externo sempre em `<conteudo_nao_confiavel>`, delimitadores neutralizados, detector heurístico com alerta, agentes sem ferramentas de ação. Documento alertado não é enviado enquanto a política for `bloquear` (padrão).
- Biblioteca: PDF e `.xlsx` extraídos no processo (sem binário nativo). O contexto leva os trechos FTS5 do mesmo projeto que casam com a pergunta, até o orçamento de caracteres.
- Isolamento: toda consulta de contexto filtra por projeto; política de dados por projeto × provedor (padrão: só pergunta e histórico).

## 7. Caminho para PostgreSQL + pgvector

| SQLite (MVP) | PostgreSQL (alvo) |
|---|---|
| `INTEGER PRIMARY KEY` | `bigint generated always as identity` |
| `TEXT` com JSON | `jsonb` |
| FTS5 `unicode61 remove_diacritics` | `tsvector` com `unaccent` + dicionário `portuguese` |
| Similaridade local por trigramas | `pg_trgm` (mesma ideia) + `pgvector` (embeddings) |
| Gatilhos `RAISE(ABORT)` | Gatilhos PL/pgSQL `RAISE EXCEPTION` |
| Orquestrador em processo | `pg-boss`: cada chamada de agente vira um job com a mesma chave de idempotência |
| `BEGIN IMMEDIATE` | `SERIALIZABLE` nas operações de limite de gasto |

Estimativa (hipótese): 3 a 5 dias de trabalho para portar esquema, consultas e testes, porque o SQL está concentrado nos módulos de domínio e coberto por testes.

## 8. Custos operacionais

**Infraestrutura (MVP):** zero além do computador onde roda. **Nuvem (etapa 3):** uma VM pequena ou PaaS + Postgres gerenciado + armazenamento de objetos; consultar preços vigentes do fornecedor escolhido no momento da contratação.

**Tokens por pergunta ao Conselho (estimativa, com os preços cadastrados em 09/12/2026):**

Hipótese de tamanho: rodada 1 = 1.500 tokens de entrada e 1.200 de saída por agente; revisão = 5.000 entrada e 1.000 saída; síntese = 12.000 entrada e 1.500 saída.

| Agente (modelo) | Preço US$/1M (entrada/saída) | Rodada 1 | Revisão | Total |
|---|---|---|---|---|
| GPT (gpt-6.2-sol) | 2 / 10 | 0,0150 | 0,0200 | 0,0350 |
| Claude (claude-opus-5-5) | 4 / 20 | 0,0300 | 0,0400 | 0,0700 |
| Grok (grok-4.7) | 2 / 6 | 0,0102 | 0,0160 | 0,0262 |
| Codex (gpt-5.3-codex) | 1,75 / 14 | 0,0194 | 0,0228 | 0,0422 |
| Eva — síntese (claude-opus-5-5) | 4 / 20 | — | — | 0,0780 |
| **Total por pergunta** | | | | **≈ US$ 0,25** |

Exemplo do cálculo (Claude, rodada 1): 1.500 × 4 / 1.000.000 + 1.200 × 20 / 1.000.000 = 0,006 + 0,024 = US$ 0,030. Ressalvas: modelos com raciocínio cobram tokens de pensamento como saída, então o custo real pode ser maior; anexar memória e documentos aumenta a entrada. O sistema mostra a estimativa prévia (teto) e o custo real de cada chamada.
