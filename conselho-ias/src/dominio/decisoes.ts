import { agora, json, transacao, type Banco } from '../db.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { indexar } from './busca.ts';
import { invalido, naoEncontrado, texto } from './erros.ts';
import { obterProjeto, obterSessao } from './workspace.ts';

const STATUS = ['proposta', 'aprovada', 'em_andamento', 'concluida', 'cancelada'];

/**
 * Salva a decisão final (a partir de uma síntese) e o plano de ação. A decisão também vira memória
 * do projeto (tipo "decisao"). Tarefas nascem "propostas": nada é executado fora do workspace.
 */
export function salvarDecisao(db: Banco, sinteseId: number, d: { titulo?: unknown; texto?: unknown; tarefas?: unknown }) {
  const s = db.prepare('SELECT * FROM sintese WHERE id = ?').get(sinteseId) as any;
  if (!s) throw naoEncontrado('Síntese');
  const sessao = obterSessao(db, s.sessao_id);
  const titulo = texto(d.titulo, 'o título da decisão', 200);
  const corpo = texto(d.texto, 'o texto da decisão', 20_000);
  const tarefas = Array.isArray(d.tarefas) ? (d.tarefas as any[]) : [];
  if (tarefas.length > 50) throw invalido('No máximo 50 tarefas por decisão.');
  return transacao(db, () => {
    const ag = agora();
    const r = db.prepare('INSERT INTO decisao (projeto_id, sessao_id, sintese_id, titulo, texto, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sessao.projeto_id, sessao.id, sinteseId, titulo, corpo, ag);
    const decisaoId = Number(r.lastInsertRowid);
    for (const t of tarefas) {
      const desc = texto(t?.descricao, 'a descrição da tarefa', 500);
      const prazo = texto(t?.prazo, 'o prazo', 10, false) || null;
      if (prazo && !/^\d{4}-\d{2}-\d{2}$/.test(prazo)) throw invalido('Prazo no formato AAAA-MM-DD.');
      db.prepare('INSERT INTO tarefa (decisao_id, projeto_id, descricao, responsavel, prazo, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(decisaoId, sessao.projeto_id, desc, texto(t?.responsavel, 'o responsável', 100, false), prazo, ag, ag);
    }
    const origem = s.origem === 'real' ? 'síntese de modelos conectados' : s.origem === 'demonstracao' ? 'síntese de DEMONSTRAÇÃO' : 'síntese sem IA';
    const m = db.prepare(`INSERT INTO memoria (projeto_id, tipo, conteudo, fonte, data_referencia, criado_em, atualizado_em) VALUES (?, 'decisao', ?, ?, ?, ?, ?)`)
      .run(sessao.projeto_id, `${titulo}: ${corpo}`.slice(0, 8000), `Sessão "${sessao.titulo}" (${origem})`, ag.slice(0, 10), ag, ag);
    const memId = Number(m.lastInsertRowid);
    db.prepare(`INSERT INTO memoria_versao (memoria_id, versao, tipo, conteudo, fonte, data_referencia, excluida, motivo, registrado_em)
                SELECT id, versao, tipo, conteudo, fonte, data_referencia, excluida, 'criação (decisão)', ? FROM memoria WHERE id = ?`).run(ag, memId);
    indexar(db, 'memoria', memId, sessao.projeto_id, 'decisao', `${titulo}: ${corpo}`);
    auditar(db, 'decisao.salva', `decisao:${decisaoId}`, { sinteseId, tarefas: tarefas.length });
    return obterDecisao(db, decisaoId);
  });
}

export function obterDecisao(db: Banco, id: number) {
  const d = db.prepare('SELECT * FROM decisao WHERE id = ?').get(id);
  if (!d) throw naoEncontrado('Decisão');
  return { ...(d as object), tarefas: db.prepare('SELECT * FROM tarefa WHERE decisao_id = ? ORDER BY id').all(id) };
}

export function listarDecisoes(db: Banco, projetoId: number) {
  obterProjeto(db, projetoId);
  const ds = db.prepare('SELECT id FROM decisao WHERE projeto_id = ? ORDER BY id DESC').all(projetoId) as { id: number }[];
  return ds.map((d) => obterDecisao(db, d.id));
}

export function atualizarTarefa(db: Banco, id: number, d: { status?: unknown; responsavel?: unknown; prazo?: unknown }) {
  const t = db.prepare('SELECT * FROM tarefa WHERE id = ?').get(id) as any;
  if (!t) throw naoEncontrado('Tarefa');
  const status = d.status !== undefined ? String(d.status) : t.status;
  if (!STATUS.includes(status)) throw invalido('Status de tarefa inválido.');
  db.prepare('UPDATE tarefa SET status = ?, responsavel = ?, prazo = ?, atualizado_em = ? WHERE id = ?')
    .run(status, d.responsavel !== undefined ? texto(d.responsavel, 'o responsável', 100, false) : t.responsavel,
      d.prazo !== undefined ? texto(d.prazo, 'o prazo', 10, false) || null : t.prazo, agora(), id);
  auditar(db, 'tarefa.alterada', `tarefa:${id}`, { de: t.status, para: status });
  return db.prepare('SELECT * FROM tarefa WHERE id = ?').get(id);
}

/** Exportação completa do projeto (a memória pertence ao usuário). Arquivos binários vão só com metadados e hash. */
export function exportarProjeto(db: Banco, projetoId: number) {
  const projeto = obterProjeto(db, projetoId);
  const salas = db.prepare('SELECT * FROM sala WHERE projeto_id = ?').all(projetoId) as any[];
  const sessoes = salas.flatMap((s) => db.prepare('SELECT * FROM sessao WHERE sala_id = ?').all(s.id) as any[]);
  return {
    formato: 'conselho-ias/exportacao@1',
    exportado_em: agora(),
    projeto,
    memorias: db.prepare('SELECT * FROM memoria WHERE projeto_id = ?').all(projetoId),
    memoria_versoes: db.prepare('SELECT v.* FROM memoria_versao v JOIN memoria m ON m.id = v.memoria_id WHERE m.projeto_id = ? ORDER BY v.memoria_id, v.versao').all(projetoId),
    documentos: db.prepare('SELECT id, nome, mime, tamanho, sha256, extracao, extracao_detalhe, alertas, excluido, criado_em, texto FROM documento WHERE projeto_id = ?').all(projetoId),
    salas,
    sessoes: sessoes.map((s) => ({
      ...s,
      execucoes: db.prepare('SELECT * FROM execucao WHERE sessao_id = ?').all(s.id),
      mensagens: db.prepare('SELECT * FROM mensagem WHERE sessao_id = ? ORDER BY id').all(s.id),
      sinteses: (db.prepare('SELECT * FROM sintese WHERE sessao_id = ?').all(s.id) as any[]).map((x) => ({
        ...x, consensos: json(x.consensos, []), divergencias: json(x.divergencias, []), evidencias: json(x.evidencias, []), riscos: json(x.riscos, []),
      })),
    })),
    decisoes: listarDecisoes(db, projetoId),
  };
}
