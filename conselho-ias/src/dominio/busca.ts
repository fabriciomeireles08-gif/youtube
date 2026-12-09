import type { Banco } from '../db.ts';

export type TipoIndice = 'memoria' | 'documento' | 'mensagem';

export function indexar(db: Banco, tipo: TipoIndice, refId: number, projetoId: number, titulo: string, texto: string): void {
  removerIndice(db, tipo, refId);
  db.prepare('INSERT INTO busca (tipo, ref_id, projeto_id, titulo, texto) VALUES (?, ?, ?, ?, ?)')
    .run(tipo, String(refId), String(projetoId), titulo, texto.slice(0, 200_000));
}

export function removerIndice(db: Banco, tipo: TipoIndice, refId: number): void {
  db.prepare('DELETE FROM busca WHERE tipo = ? AND ref_id = ?').run(tipo, String(refId));
}

/** Converte a consulta do usuário em termos FTS5 seguros (sem operadores injetáveis). */
function consultaFts(q: string): string {
  const termos = q.normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
  return termos.slice(0, 12).map((t) => `"${t}"*`).join(' ');
}

export interface Resultado { tipo: string; ref_id: number; titulo: string; trecho: string; pontuacao: number; metodo: string }

/** Busca textual (FTS5, sem acento) restrita ao projeto. */
export function buscarTexto(db: Banco, projetoId: number, q: string, limite = 20): Resultado[] {
  const f = consultaFts(q);
  if (!f) return [];
  const linhas = db.prepare(`SELECT tipo, ref_id, titulo, snippet(busca, 4, '[', ']', ' … ', 18) AS trecho, bm25(busca) AS rank
                             FROM busca WHERE busca MATCH ? AND projeto_id = ? ORDER BY rank LIMIT ?`)
    .all(f, String(projetoId), limite) as any[];
  return linhas.map((l) => ({ tipo: l.tipo, ref_id: Number(l.ref_id), titulo: l.titulo, trecho: l.trecho, pontuacao: -l.rank, metodo: 'textual' }));
}

// ---- Similaridade local (aproximação semântica sem IA) ----
function semAcento(t: string) {
  return t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
function vetor(t: string): Map<string, number> {
  const v = new Map<string, number>();
  for (const palavra of semAcento(t).match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    const p = ` ${palavra} `;
    for (let i = 0; i < p.length - 2; i++) {
      const g = p.slice(i, i + 3);
      v.set(g, (v.get(g) ?? 0) + 1);
    }
  }
  return v;
}
function cosseno(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0, na = 0, nb = 0;
  for (const [k, x] of a) { na += x * x; const y = b.get(k); if (y) dot += x * y; }
  for (const y of b.values()) nb += y * y;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * "Semântica local": similaridade por trigramas de caracteres. Encontra variações de palavra
 * (inventário/inventariar) e termos parecidos, mas NÃO entende sinônimos. A busca semântica real
 * (embeddings + pgvector) entra quando um provedor de embeddings for autorizado (ver docs/ROADMAP.md).
 */
export function buscarSimilar(db: Banco, projetoId: number, q: string, limite = 10): Resultado[] {
  const vq = vetor(q);
  if (vq.size === 0) return [];
  const linhas = db.prepare('SELECT tipo, ref_id, titulo, texto FROM busca WHERE projeto_id = ?').all(String(projetoId)) as any[];
  const res: Resultado[] = [];
  for (const l of linhas) {
    // Documentos longos: compara por trechos de ~800 caracteres e fica com o melhor.
    const texto = String(l.texto);
    let melhor = 0, trecho = texto.slice(0, 240);
    for (let i = 0; i < Math.max(1, texto.length); i += 800) {
      const parte = texto.slice(i, i + 800);
      const s = cosseno(vq, vetor(`${l.titulo} ${parte}`));
      if (s > melhor) { melhor = s; trecho = parte.slice(0, 240); }
      if (i > 400_000) break;
    }
    if (melhor > 0.12) res.push({ tipo: l.tipo, ref_id: Number(l.ref_id), titulo: l.titulo, trecho, pontuacao: Number(melhor.toFixed(3)), metodo: 'similaridade_local' });
  }
  return res.sort((a, b) => b.pontuacao - a.pontuacao).slice(0, limite);
}
