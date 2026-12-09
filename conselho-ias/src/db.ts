import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR_MIGRACOES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export type Banco = DatabaseSync;

export function agora(): string {
  return new Date().toISOString();
}

/** Abre o banco e aplica migrações numeradas ainda não aplicadas. ':memory:' para testes. */
export function abrirBanco(arquivo: string): Banco {
  if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const db = new DatabaseSync(arquivo);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS migracao (nome TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL)');
  const aplicadas = new Set(
    (db.prepare('SELECT nome FROM migracao').all() as { nome: string }[]).map((m) => m.nome),
  );
  const arquivos = fs.readdirSync(DIR_MIGRACOES).filter((f) => f.endsWith('.sql')).sort();
  for (const nome of arquivos) {
    if (aplicadas.has(nome)) continue;
    const sql = fs.readFileSync(path.join(DIR_MIGRACOES, nome), 'utf8');
    transacao(db, () => {
      db.exec(sql);
      db.prepare('INSERT INTO migracao (nome, aplicada_em) VALUES (?, ?)').run(nome, agora());
    });
  }
  return db;
}

/** Transação curta (BEGIN IMMEDIATE). Não aninhar. */
export function transacao<T>(db: Banco, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function json<T>(texto: string | null | undefined, padrao: T): T {
  if (!texto) return padrao;
  try {
    return JSON.parse(texto) as T;
  } catch {
    return padrao;
  }
}
