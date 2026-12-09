-- 003 — (a) preços com vigência (início/fim) e tarifa de prompt longo; (b) contador de falhas de login persistente.
-- A tabela modelo_preco é recriada (SQLite não altera chave primária); TODOS os dados existentes são copiados.
-- Nenhuma outra tabela referencia modelo_preco.

CREATE TABLE modelo_preco_nova (
  id INTEGER PRIMARY KEY,
  provedor_id TEXT NOT NULL REFERENCES provedor(id),
  modelo TEXT NOT NULL,
  -- Vigência em datas (AAAA-MM-DD, fuso America/Sao_Paulo), ambas inclusivas. 2000-01-01 = "desde sempre".
  vigente_de TEXT NOT NULL DEFAULT '2000-01-01',
  vigente_ate TEXT,
  entrada_usd_mtok REAL NOT NULL CHECK (entrada_usd_mtok >= 0),
  saida_usd_mtok REAL NOT NULL CHECK (saida_usd_mtok >= 0),
  -- Prompt longo: a partir de `limiar_entrada_tokens` tokens de entrada, a requisição INTEIRA usa a tarifa longa.
  -- Com limiar definido e sem tarifa longa, a chamada acima do limiar é BLOQUEADA.
  limiar_entrada_tokens INTEGER CHECK (limiar_entrada_tokens IS NULL OR limiar_entrada_tokens > 0),
  entrada_longa_usd_mtok REAL CHECK (entrada_longa_usd_mtok IS NULL OR entrada_longa_usd_mtok >= 0),
  saida_longa_usd_mtok REAL CHECK (saida_longa_usd_mtok IS NULL OR saida_longa_usd_mtok >= 0),
  fonte TEXT NOT NULL,
  consultado_em TEXT NOT NULL,
  confianca TEXT NOT NULL DEFAULT 'oficial' CHECK (confianca IN ('oficial','secundaria','hipotese')),
  UNIQUE (provedor_id, modelo, vigente_de),
  CHECK (vigente_ate IS NULL OR vigente_ate >= vigente_de)
);

INSERT INTO modelo_preco_nova (provedor_id, modelo, entrada_usd_mtok, saida_usd_mtok, fonte, consultado_em)
  SELECT provedor_id, modelo, entrada_usd_mtok, saida_usd_mtok, fonte, consultado_em FROM modelo_preco;

DROP TABLE modelo_preco;
ALTER TABLE modelo_preco_nova RENAME TO modelo_preco;

-- Falhas de login por origem (sobrevive a reinício do servidor).
CREATE TABLE login_tentativa (
  origem TEXT PRIMARY KEY,
  falhas INTEGER NOT NULL,
  desde_ms INTEGER NOT NULL
);
