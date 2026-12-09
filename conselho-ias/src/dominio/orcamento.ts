import type { Banco } from '../db.ts';

/** Estimativa conservadora: ~3,5 caracteres por token em português. Exibida sempre como "estimativa". */
export function estimarTokens(texto: string): number {
  return Math.ceil(texto.length / 3.5);
}

export interface Preco { entrada_usd_mtok: number; saida_usd_mtok: number }

export function preco(db: Banco, provedorId: string, modelo: string): Preco | undefined {
  return db.prepare('SELECT entrada_usd_mtok, saida_usd_mtok FROM modelo_preco WHERE provedor_id = ? AND modelo = ?').get(provedorId, modelo) as Preco | undefined;
}

export function custo(p: Preco, tokensEntrada: number, tokensSaida: number): number {
  return (tokensEntrada * p.entrada_usd_mtok + tokensSaida * p.saida_usd_mtok) / 1_000_000;
}

function gasto(db: Banco, where: string, ...params: (string | number)[]): number {
  return (db.prepare(`SELECT COALESCE(SUM(COALESCE(m.custo_usd, m.custo_estimado_usd)), 0) AS t FROM mensagem m
                      JOIN sessao s ON s.id = m.sessao_id JOIN sala a ON a.id = s.sala_id
                      WHERE m.origem = 'real' AND m.status IN ('concluida','transmitindo','erro','cancelada') AND ${where}`).get(...params) as { t: number }).t;
}

/**
 * Confere os três limites (sessão, projeto, provedor) ANTES da chamada, somando o gasto já feito
 * com o custo máximo estimado desta chamada (entrada estimada + saída no teto de tokens).
 */
export function conferirLimites(db: Banco, a: { sessaoId: number; projetoId: number; provedorId: string; estimativa: number }): string | null {
  const s = db.prepare('SELECT limite_gasto_usd FROM sessao WHERE id = ?').get(a.sessaoId) as { limite_gasto_usd: number | null };
  const p = db.prepare('SELECT limite_gasto_usd FROM projeto WHERE id = ?').get(a.projetoId) as { limite_gasto_usd: number | null };
  const v = db.prepare('SELECT limite_gasto_usd FROM provedor WHERE id = ?').get(a.provedorId) as { limite_gasto_usd: number | null };
  const checar: [string, number | null, () => number][] = [
    ['da sessão', s?.limite_gasto_usd ?? null, () => gasto(db, 's.id = ?', a.sessaoId)],
    ['do projeto', p?.limite_gasto_usd ?? null, () => gasto(db, 'a.projeto_id = ?', a.projetoId)],
    ['do provedor', v?.limite_gasto_usd ?? null, () => gasto(db, 'm.provedor_id = ?', a.provedorId)],
  ];
  for (const [nome, limite, atual] of checar) {
    if (limite === null) continue;
    const g = atual();
    if (g + a.estimativa > limite) {
      return `Limite de gasto ${nome} (US$ ${limite.toFixed(4)}) seria ultrapassado: gasto US$ ${g.toFixed(4)} + estimativa US$ ${a.estimativa.toFixed(4)}.`;
    }
  }
  return null;
}
