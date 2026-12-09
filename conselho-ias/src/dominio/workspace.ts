import { agora, type Banco } from '../db.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { naoEncontrado, numeroOpcional, texto } from './erros.ts';

export function listarProjetos(db: Banco) {
  return db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM memoria m WHERE m.projeto_id = p.id AND m.excluida = 0) AS memorias,
                            (SELECT COUNT(*) FROM documento d WHERE d.projeto_id = p.id AND d.excluido = 0) AS documentos
                     FROM projeto p WHERE p.arquivado = 0 ORDER BY p.id`).all();
}

export function obterProjeto(db: Banco, id: number) {
  const p = db.prepare('SELECT * FROM projeto WHERE id = ?').get(id);
  if (!p) throw naoEncontrado('Projeto');
  return p as { id: number; nome: string; limite_gasto_usd: number | null };
}

export function criarProjeto(db: Banco, dados: { nome?: unknown; descricao?: unknown }) {
  const nome = texto(dados.nome, 'o nome do projeto', 80);
  const descricao = texto(dados.descricao, 'a descrição', 500, false);
  const ag = agora();
  const r = db.prepare('INSERT INTO projeto (nome, descricao, criado_em) VALUES (?, ?, ?)').run(nome, descricao, ag);
  db.prepare('INSERT INTO sala (projeto_id, nome, criado_em) VALUES (?, ?, ?)').run(r.lastInsertRowid, 'Geral', ag);
  auditar(db, 'projeto.criado', `projeto:${r.lastInsertRowid}`, { nome });
  return obterProjeto(db, Number(r.lastInsertRowid));
}

export function atualizarProjeto(db: Banco, id: number, dados: { nome?: unknown; descricao?: unknown; limite_gasto_usd?: unknown }) {
  const p = obterProjeto(db, id) as any;
  const nome = dados.nome !== undefined ? texto(dados.nome, 'o nome do projeto', 80) : p.nome;
  const descricao = dados.descricao !== undefined ? texto(dados.descricao, 'a descrição', 500, false) : p.descricao;
  const limite = dados.limite_gasto_usd !== undefined ? numeroOpcional(dados.limite_gasto_usd, 'limite de gasto') : p.limite_gasto_usd;
  db.prepare('UPDATE projeto SET nome = ?, descricao = ?, limite_gasto_usd = ? WHERE id = ?').run(nome, descricao, limite, id);
  auditar(db, 'projeto.alterado', `projeto:${id}`, { nome, limite });
  return obterProjeto(db, id);
}

export function listarSalas(db: Banco, projetoId: number) {
  obterProjeto(db, projetoId);
  return db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM sessao x WHERE x.sala_id = s.id) AS sessoes FROM sala s WHERE projeto_id = ? ORDER BY id`).all(projetoId);
}

export function criarSala(db: Banco, projetoId: number, dados: { nome?: unknown }) {
  obterProjeto(db, projetoId);
  const nome = texto(dados.nome, 'o nome da sala', 80);
  const r = db.prepare('INSERT INTO sala (projeto_id, nome, criado_em) VALUES (?, ?, ?)').run(projetoId, nome, agora());
  return db.prepare('SELECT * FROM sala WHERE id = ?').get(r.lastInsertRowid);
}

export function obterSala(db: Banco, id: number) {
  const s = db.prepare('SELECT * FROM sala WHERE id = ?').get(id);
  if (!s) throw naoEncontrado('Sala');
  return s as { id: number; projeto_id: number; nome: string };
}

export function listarSessoes(db: Banco, salaId: number) {
  obterSala(db, salaId);
  return db.prepare('SELECT * FROM sessao WHERE sala_id = ? ORDER BY atualizado_em DESC').all(salaId);
}

export function criarSessao(db: Banco, salaId: number, dados: { titulo?: unknown; limite_rodadas?: unknown; limite_gasto_usd?: unknown }) {
  obterSala(db, salaId);
  const titulo = texto(dados.titulo, 'o título da sessão', 120, false) || `Sessão de ${new Date().toLocaleDateString('pt-BR')}`;
  const rodadas = Math.min(5, Math.max(1, Number(dados.limite_rodadas ?? 2) || 2));
  const limite = numeroOpcional(dados.limite_gasto_usd, 'limite de gasto');
  const ag = agora();
  const r = db.prepare('INSERT INTO sessao (sala_id, titulo, limite_rodadas, limite_gasto_usd, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)')
    .run(salaId, titulo, rodadas, limite, ag, ag);
  return obterSessao(db, Number(r.lastInsertRowid));
}

export interface SessaoCompleta {
  id: number; sala_id: number; projeto_id: number; titulo: string; limite_rodadas: number; limite_gasto_usd: number | null;
}

export function obterSessao(db: Banco, id: number): SessaoCompleta {
  const s = db.prepare(`SELECT x.*, s.projeto_id FROM sessao x JOIN sala s ON s.id = x.sala_id WHERE x.id = ?`).get(id);
  if (!s) throw naoEncontrado('Sessão');
  return s as unknown as SessaoCompleta;
}

export function atualizarSessao(db: Banco, id: number, dados: { titulo?: unknown; limite_rodadas?: unknown; limite_gasto_usd?: unknown }) {
  const s = obterSessao(db, id);
  const titulo = dados.titulo !== undefined ? texto(dados.titulo, 'o título', 120) : s.titulo;
  const rodadas = dados.limite_rodadas !== undefined ? Math.min(5, Math.max(1, Number(dados.limite_rodadas) || 2)) : s.limite_rodadas;
  const limite = dados.limite_gasto_usd !== undefined ? numeroOpcional(dados.limite_gasto_usd, 'limite de gasto') : s.limite_gasto_usd;
  db.prepare('UPDATE sessao SET titulo = ?, limite_rodadas = ?, limite_gasto_usd = ?, atualizado_em = ? WHERE id = ?')
    .run(titulo, rodadas, limite, agora(), id);
  return obterSessao(db, id);
}

export function detalheSessao(db: Banco, id: number) {
  const sessao = obterSessao(db, id);
  const mensagens = db.prepare('SELECT * FROM mensagem WHERE sessao_id = ? ORDER BY id').all(id);
  const execucoes = db.prepare('SELECT * FROM execucao WHERE sessao_id = ? ORDER BY id').all(id);
  const sinteses = db.prepare('SELECT * FROM sintese WHERE sessao_id = ? ORDER BY id').all(id);
  const gasto = db.prepare(`SELECT COALESCE(SUM(COALESCE(custo_usd, custo_estimado_usd)), 0) AS total FROM mensagem WHERE sessao_id = ? AND origem = 'real'`).get(id) as { total: number };
  return { sessao, mensagens, execucoes, sinteses, gasto_real_usd: gasto.total };
}
