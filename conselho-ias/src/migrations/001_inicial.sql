-- Conselho de IAs — esquema inicial (SQLite; mapeamento para PostgreSQL em docs/MODELO_DADOS.md)
PRAGMA foreign_keys = ON;

CREATE TABLE configuracao (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

CREATE TABLE sessao_login (
  token_hash TEXT PRIMARY KEY,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  ultimo_uso TEXT NOT NULL
);

CREATE TABLE projeto (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE,
  descricao TEXT NOT NULL DEFAULT '',
  limite_gasto_usd REAL,
  arquivado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);

CREATE TABLE sala (
  id INTEGER PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  nome TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE (projeto_id, nome)
);

CREATE TABLE sessao (
  id INTEGER PRIMARY KEY,
  sala_id INTEGER NOT NULL REFERENCES sala(id),
  titulo TEXT NOT NULL,
  limite_rodadas INTEGER NOT NULL DEFAULT 2 CHECK (limite_rodadas BETWEEN 1 AND 5),
  limite_gasto_usd REAL,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

-- Provedor = conta/API externa. A chave NUNCA fica no banco: só o nome da variável de ambiente.
CREATE TABLE provedor (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('anthropic','openai','xai','gemini','openai_compat')),
  base_url TEXT,
  variavel_chave TEXT NOT NULL,
  habilitado INTEGER NOT NULL DEFAULT 1,
  autorizado_em TEXT,
  limite_gasto_usd REAL,
  criado_em TEXT NOT NULL
);

CREATE TABLE modelo_preco (
  provedor_id TEXT NOT NULL REFERENCES provedor(id),
  modelo TEXT NOT NULL,
  entrada_usd_mtok REAL NOT NULL CHECK (entrada_usd_mtok >= 0),
  saida_usd_mtok REAL NOT NULL CHECK (saida_usd_mtok >= 0),
  fonte TEXT NOT NULL,
  consultado_em TEXT NOT NULL,
  PRIMARY KEY (provedor_id, modelo)
);

-- Agente = papel configurado NESTE workspace (não é a conta/assinatura da IA na plataforma original).
CREATE TABLE agente (
  id TEXT PRIMARY KEY CHECK (id GLOB '[a-z]*' AND length(id) <= 30),
  nome TEXT NOT NULL,
  funcao TEXT NOT NULL,
  instrucoes TEXT NOT NULL,
  provedor_id TEXT NOT NULL REFERENCES provedor(id),
  modelo TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT '#64748b',
  coordenador INTEGER NOT NULL DEFAULT 0,
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 100,
  max_tokens_saida INTEGER NOT NULL DEFAULT 4000,
  atualizado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX agente_um_coordenador ON agente(coordenador) WHERE coordenador = 1;

CREATE TABLE execucao (
  id INTEGER PRIMARY KEY,
  sessao_id INTEGER NOT NULL REFERENCES sessao(id),
  modo TEXT NOT NULL CHECK (modo IN ('individual','comparacao','conselho')),
  pergunta TEXT NOT NULL,
  participantes TEXT NOT NULL,          -- JSON: ids dos agentes
  limite_rodadas INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('executando','concluida','cancelada','erro','interrompida')),
  erro TEXT,
  iniciado_em TEXT NOT NULL,
  concluido_em TEXT
);

CREATE TABLE mensagem (
  id INTEGER PRIMARY KEY,
  sessao_id INTEGER NOT NULL REFERENCES sessao(id),
  execucao_id INTEGER REFERENCES execucao(id),
  rodada INTEGER NOT NULL DEFAULT 0,
  etapa TEXT NOT NULL CHECK (etapa IN ('pergunta','resposta','revisao','sintese')),
  autor TEXT NOT NULL,                  -- 'usuario' ou id do agente
  agente_nome TEXT,
  provedor_id TEXT,
  modelo TEXT,
  origem TEXT NOT NULL CHECK (origem IN ('usuario','demonstracao','real','local')),
  status TEXT NOT NULL CHECK (status IN ('pendente','transmitindo','concluida','erro','cancelada','bloqueada','indisponivel')),
  conteudo TEXT NOT NULL DEFAULT '',
  erro TEXT,
  tokens_entrada INTEGER,
  tokens_saida INTEGER,
  custo_estimado_usd REAL,
  custo_usd REAL,
  duracao_ms INTEGER,
  chave_idempotencia TEXT UNIQUE,
  criado_em TEXT NOT NULL,
  concluido_em TEXT
);
CREATE INDEX mensagem_sessao ON mensagem(sessao_id, id);

-- Conteúdo original de cada agente é preservado: só mensagens em andamento mudam.
CREATE TRIGGER mensagem_concluida_imutavel BEFORE UPDATE OF conteudo ON mensagem
WHEN OLD.status IN ('concluida','erro','cancelada','bloqueada','indisponivel')
BEGIN SELECT RAISE(ABORT, 'mensagem finalizada é imutável'); END;

CREATE TABLE sintese (
  id INTEGER PRIMARY KEY,
  execucao_id INTEGER NOT NULL REFERENCES execucao(id),
  rodada INTEGER NOT NULL DEFAULT 1,
  sessao_id INTEGER NOT NULL REFERENCES sessao(id),
  mensagem_id INTEGER REFERENCES mensagem(id),
  origem TEXT NOT NULL CHECK (origem IN ('demonstracao','real','local')),
  consensos TEXT NOT NULL DEFAULT '[]',
  divergencias TEXT NOT NULL DEFAULT '[]',
  evidencias TEXT NOT NULL DEFAULT '[]',
  riscos TEXT NOT NULL DEFAULT '[]',
  recomendacao TEXT NOT NULL DEFAULT '',
  texto TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);

CREATE TABLE decisao (
  id INTEGER PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  sessao_id INTEGER REFERENCES sessao(id),
  sintese_id INTEGER REFERENCES sintese(id),
  titulo TEXT NOT NULL,
  texto TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

CREATE TABLE tarefa (
  id INTEGER PRIMARY KEY,
  decisao_id INTEGER NOT NULL REFERENCES decisao(id),
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  descricao TEXT NOT NULL,
  responsavel TEXT NOT NULL DEFAULT '',
  prazo TEXT,
  status TEXT NOT NULL DEFAULT 'proposta' CHECK (status IN ('proposta','aprovada','em_andamento','concluida','cancelada')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE memoria (
  id INTEGER PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  tipo TEXT NOT NULL CHECK (tipo IN ('fato','regra','decisao','fonte')),
  conteudo TEXT NOT NULL,
  fonte TEXT NOT NULL DEFAULT '',
  data_referencia TEXT,
  versao INTEGER NOT NULL DEFAULT 1,
  excluida INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE memoria_versao (
  id INTEGER PRIMARY KEY,
  memoria_id INTEGER NOT NULL REFERENCES memoria(id),
  versao INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  conteudo TEXT NOT NULL,
  fonte TEXT NOT NULL,
  data_referencia TEXT,
  excluida INTEGER NOT NULL,
  motivo TEXT NOT NULL,
  registrado_em TEXT NOT NULL,
  UNIQUE (memoria_id, versao)
);
CREATE TRIGGER memoria_versao_imutavel BEFORE UPDATE ON memoria_versao
BEGIN SELECT RAISE(ABORT, 'histórico de memória é imutável'); END;
CREATE TRIGGER memoria_versao_sem_exclusao BEFORE DELETE ON memoria_versao
BEGIN SELECT RAISE(ABORT, 'histórico de memória é imutável'); END;

CREATE TABLE documento (
  id INTEGER PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  nome TEXT NOT NULL,
  mime TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  extracao TEXT NOT NULL CHECK (extracao IN ('ok','sem_texto','pendente')),
  alertas TEXT NOT NULL DEFAULT '[]',
  excluido INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);

-- Controle granular: o que de cada projeto pode ir para cada provedor. Padrão: nada além da pergunta.
CREATE TABLE compartilhamento (
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  provedor_id TEXT NOT NULL REFERENCES provedor(id),
  enviar_memoria INTEGER NOT NULL DEFAULT 0,
  enviar_documentos INTEGER NOT NULL DEFAULT 0,
  enviar_historico INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (projeto_id, provedor_id)
);

CREATE TABLE auditoria (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  acao TEXT NOT NULL,
  alvo TEXT NOT NULL DEFAULT '',
  detalhe TEXT NOT NULL DEFAULT '{}'
);
CREATE TRIGGER auditoria_imutavel BEFORE UPDATE ON auditoria
BEGIN SELECT RAISE(ABORT, 'auditoria é imutável'); END;
CREATE TRIGGER auditoria_sem_exclusao BEFORE DELETE ON auditoria
BEGIN SELECT RAISE(ABORT, 'auditoria é imutável'); END;

-- Índice de busca textual (sem acento, por projeto).
CREATE VIRTUAL TABLE busca USING fts5(
  tipo UNINDEXED, ref_id UNINDEXED, projeto_id UNINDEXED, titulo, texto,
  tokenize = 'unicode61 remove_diacritics 2'
);
