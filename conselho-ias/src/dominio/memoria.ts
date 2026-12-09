import { agora, transacao, type Banco } from '../db.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { indexar, removerIndice } from './busca.ts';
import { invalido, naoEncontrado, texto } from './erros.ts';
import { obterProjeto } from './workspace.ts';

const TIPOS = ['fato', 'regra', 'decisao', 'fonte'] as const;
type Tipo = (typeof TIPOS)[number];

export interface Memoria {
  id: number; projeto_id: number; tipo: Tipo; conteudo: string; fonte: string; data_referencia: string | null;
  versao: number; excluida: number; criado_em: string; atualizado_em: string;
}

function validar(d: Record<string, unknown>) {
  const tipo = d.tipo as Tipo;
  if (!TIPOS.includes(tipo)) throw invalido('Tipo de memória inválido (fato, regra, decisão ou fonte).');
  const data = texto(d.data_referencia, 'a data de referência', 10, false) || null;
  if (data && !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw invalido('Data de referência deve estar no formato AAAA-MM-DD.');
  return { tipo, conteudo: texto(d.conteudo, 'o conteúdo da memória', 8000), fonte: texto(d.fonte, 'a fonte', 500, false), data };
}

function registrarVersao(db: Banco, m: Memoria, motivo: string) {
  db.prepare(`INSERT INTO memoria_versao (memoria_id, versao, tipo, conteudo, fonte, data_referencia, excluida, motivo, registrado_em)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(m.id, m.versao, m.tipo, m.conteudo, m.fonte, m.data_referencia, m.excluida, motivo, agora());
}

export function obterMemoria(db: Banco, id: number): Memoria {
  const m = db.prepare('SELECT * FROM memoria WHERE id = ?').get(id) as Memoria | undefined;
  if (!m) throw naoEncontrado('Memória');
  return m;
}

export function listarMemorias(db: Banco, projetoId: number, incluirExcluidas = false): Memoria[] {
  obterProjeto(db, projetoId);
  return db.prepare(`SELECT * FROM memoria WHERE projeto_id = ? ${incluirExcluidas ? '' : 'AND excluida = 0'} ORDER BY atualizado_em DESC`)
    .all(projetoId) as unknown as Memoria[];
}

export function criarMemoria(db: Banco, projetoId: number, d: Record<string, unknown>): Memoria {
  obterProjeto(db, projetoId);
  const v = validar(d);
  return transacao(db, () => {
    const ag = agora();
    const r = db.prepare(`INSERT INTO memoria (projeto_id, tipo, conteudo, fonte, data_referencia, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(projetoId, v.tipo, v.conteudo, v.fonte, v.data, ag, ag);
    const m = obterMemoria(db, Number(r.lastInsertRowid));
    registrarVersao(db, m, 'criação');
    indexar(db, 'memoria', m.id, projetoId, `${m.tipo}: ${m.fonte}`, m.conteudo);
    auditar(db, 'memoria.criada', `memoria:${m.id}`, { projetoId, tipo: m.tipo });
    return m;
  });
}

export function corrigirMemoria(db: Banco, id: number, d: Record<string, unknown>): Memoria {
  const atual = obterMemoria(db, id);
  if (atual.excluida) throw invalido('Memória excluída: restaure antes de corrigir.');
  const v = validar({ ...atual, data_referencia: atual.data_referencia ?? '', ...d });
  const motivo = texto(d.motivo, 'o motivo da correção', 300, false) || 'correção';
  return transacao(db, () => {
    db.prepare(`UPDATE memoria SET tipo = ?, conteudo = ?, fonte = ?, data_referencia = ?, versao = versao + 1, atualizado_em = ? WHERE id = ?`)
      .run(v.tipo, v.conteudo, v.fonte, v.data, agora(), id);
    const m = obterMemoria(db, id);
    registrarVersao(db, m, motivo);
    indexar(db, 'memoria', m.id, m.projeto_id, `${m.tipo}: ${m.fonte}`, m.conteudo);
    auditar(db, 'memoria.corrigida', `memoria:${id}`, { versao: m.versao });
    return m;
  });
}

/** Exclusão lógica: some do contexto e da busca, mas o histórico versionado é preservado. */
export function excluirMemoria(db: Banco, id: number, motivo = 'exclusão'): Memoria {
  const atual = obterMemoria(db, id);
  if (atual.excluida) return atual;
  return transacao(db, () => {
    db.prepare('UPDATE memoria SET excluida = 1, versao = versao + 1, atualizado_em = ? WHERE id = ?').run(agora(), id);
    const m = obterMemoria(db, id);
    registrarVersao(db, m, motivo);
    removerIndice(db, 'memoria', id);
    auditar(db, 'memoria.excluida', `memoria:${id}`, {});
    return m;
  });
}

export function restaurarMemoria(db: Banco, id: number): Memoria {
  const atual = obterMemoria(db, id);
  if (!atual.excluida) return atual;
  return transacao(db, () => {
    db.prepare('UPDATE memoria SET excluida = 0, versao = versao + 1, atualizado_em = ? WHERE id = ?').run(agora(), id);
    const m = obterMemoria(db, id);
    registrarVersao(db, m, 'restauração');
    indexar(db, 'memoria', m.id, m.projeto_id, `${m.tipo}: ${m.fonte}`, m.conteudo);
    auditar(db, 'memoria.restaurada', `memoria:${id}`, {});
    return m;
  });
}

export function versoesMemoria(db: Banco, id: number) {
  obterMemoria(db, id);
  return db.prepare('SELECT * FROM memoria_versao WHERE memoria_id = ? ORDER BY versao').all(id);
}
