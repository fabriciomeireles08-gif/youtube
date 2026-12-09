import { transacao, type Banco } from '../db.ts';
import { indexar, removerIndice } from './busca.ts';

/** Tamanho alvo de cada trecho enviado ao modelo. A busca FTS5 ranqueia trechos, não o arquivo inteiro. */
export const TAMANHO_TRECHO = 1_200;
export const SOBREPOSICAO_TRECHO = 150;
const MAX_TRECHOS = 400;

/**
 * Divide o texto em trechos com sobreposição, preferindo quebra de linha.
 * A sobreposição evita que uma frase cortada ao meio suma da busca.
 */
export function dividirTrechos(texto: string, tamanho = TAMANHO_TRECHO, sobreposicao = SOBREPOSICAO_TRECHO): string[] {
  const limpo = texto.replace(/\r\n/g, '\n').trim();
  if (!limpo) return [];
  const trechos: string[] = [];
  let inicio = 0;
  while (inicio < limpo.length && trechos.length < MAX_TRECHOS) {
    let fim = Math.min(limpo.length, inicio + tamanho);
    if (fim < limpo.length) {
      const quebra = limpo.lastIndexOf('\n', fim);
      if (quebra > inicio + Math.floor(tamanho / 2)) fim = quebra + 1;
    }
    const pedaco = limpo.slice(inicio, fim).trim();
    if (pedaco) trechos.push(pedaco);
    if (fim >= limpo.length) break;
    const proximo = fim - sobreposicao;
    inicio = proximo > inicio ? proximo : fim;
  }
  return trechos;
}

/** Grava os trechos e o índice FTS5 (tipo documento_trecho + o documento inteiro, para a busca da biblioteca). */
export function gravarTrechos(db: Banco, documentoId: number, projetoId: number, nome: string, texto: string): number {
  const partes = dividirTrechos(texto);
  partes.forEach((pedaco, i) => {
    const ordem = i + 1;
    const r = db.prepare('INSERT INTO documento_trecho (documento_id, projeto_id, ordem, texto) VALUES (?, ?, ?, ?)')
      .run(documentoId, projetoId, ordem, pedaco);
    indexar(db, 'documento_trecho', Number(r.lastInsertRowid), projetoId, `${nome} · trecho ${ordem}`, pedaco);
  });
  if (texto.trim()) indexar(db, 'documento', documentoId, projetoId, nome, texto);
  return partes.length;
}

export function apagarTrechos(db: Banco, documentoId: number): void {
  const ids = db.prepare('SELECT id FROM documento_trecho WHERE documento_id = ?').all(documentoId) as { id: number }[];
  for (const { id } of ids) removerIndice(db, 'documento_trecho', id);
  db.prepare('DELETE FROM documento_trecho WHERE documento_id = ?').run(documentoId);
}

/** Documentos gravados antes da migração 004 têm texto, mas ainda não têm trechos. */
export function garantirTrechosDoProjeto(db: Banco, projetoId: number): void {
  const faltam = db.prepare(`SELECT id, projeto_id, nome, texto FROM documento
    WHERE projeto_id = ? AND excluido = 0 AND texto != ''
      AND NOT EXISTS (SELECT 1 FROM documento_trecho t WHERE t.documento_id = documento.id)`).all(projetoId) as { id: number; projeto_id: number; nome: string; texto: string }[];
  if (!faltam.length) return;
  transacao(db, () => {
    for (const d of faltam) {
      const existe = db.prepare('SELECT 1 AS ok FROM documento_trecho WHERE documento_id = ?').get(d.id);
      if (existe) continue;
      gravarTrechos(db, d.id, d.projeto_id, d.nome, d.texto);
    }
  });
}
