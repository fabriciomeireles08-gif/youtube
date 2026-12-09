-- 004 — Extração com status de erro e trechos para recuperação por busca.
-- O SQLite não altera CHECK: a tabela documento é recriada e os dados existentes são copiados.
-- Nenhuma outra tabela referencia documento. documento_trecho guarda os pedaços enviados ao modelo.

CREATE TABLE documento_nova (
  id INTEGER PRIMARY KEY,
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  nome TEXT NOT NULL,
  mime TEXT NOT NULL,
  tamanho INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  extracao TEXT NOT NULL CHECK (extracao IN ('ok','sem_texto','pendente','erro')),
  extracao_detalhe TEXT NOT NULL DEFAULT '',
  alertas TEXT NOT NULL DEFAULT '[]',
  excluido INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);

INSERT INTO documento_nova (id, projeto_id, nome, mime, tamanho, sha256, texto, extracao, alertas, excluido, criado_em)
  SELECT id, projeto_id, nome, mime, tamanho, sha256, texto, extracao, alertas, excluido, criado_em FROM documento;

DROP TABLE documento;
ALTER TABLE documento_nova RENAME TO documento;

CREATE TABLE documento_trecho (
  id INTEGER PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documento(id),
  projeto_id INTEGER NOT NULL REFERENCES projeto(id),
  ordem INTEGER NOT NULL,
  texto TEXT NOT NULL,
  UNIQUE (documento_id, ordem)
);
CREATE INDEX idx_documento_trecho_projeto ON documento_trecho(projeto_id);
