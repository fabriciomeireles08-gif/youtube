import type { Configuracao } from '../config.ts';
import type { Banco } from '../db.ts';

/** Estimativa conservadora: ~3,5 caracteres por token em português. Exibida sempre como "estimativa". */
export function estimarTokens(texto: string): number {
  return Math.ceil(texto.length / 3.5);
}

export interface Preco {
  entrada_usd_mtok: number; saida_usd_mtok: number;
  /** A partir deste nº de tokens de entrada, a requisição inteira usa a tarifa longa. */
  limiar_entrada_tokens?: number | null;
  entrada_longa_usd_mtok?: number | null; saida_longa_usd_mtok?: number | null;
}

const FUSO_MS = -3 * 3600_000; // America/Sao_Paulo (UTC-3 fixo: sem horário de verão desde 2019)

/** Data de hoje (AAAA-MM-DD) no fuso de São Paulo. */
export function hojeSP(agoraMs = Date.now()): string {
  return new Date(agoraMs + FUSO_MS).toISOString().slice(0, 10);
}

/** Início do mês corrente (São Paulo) como instante ISO UTC, comparável com `mensagem.criado_em`. */
export function inicioDoMesSP(agoraMs = Date.now()): string {
  return new Date(Date.parse(`${hojeSP(agoraMs).slice(0, 7)}-01T00:00:00-03:00`)).toISOString();
}

/** Preço vigente HOJE para o modelo (maior `vigente_de` que cobre a data). Sem preço vigente = undefined (uso real bloqueado). */
export function preco(db: Banco, provedorId: string, modelo: string, agoraMs = Date.now()): Preco | undefined {
  const dia = hojeSP(agoraMs);
  return db.prepare(`SELECT entrada_usd_mtok, saida_usd_mtok, limiar_entrada_tokens, entrada_longa_usd_mtok, saida_longa_usd_mtok FROM modelo_preco
                     WHERE provedor_id = ? AND modelo = ? AND vigente_de <= ? AND (vigente_ate IS NULL OR vigente_ate >= ?)
                     ORDER BY vigente_de DESC LIMIT 1`).get(provedorId, modelo, dia, dia) as Preco | undefined;
}

function acimaDoLimiar(p: Preco, tokensEntrada: number): boolean {
  return p.limiar_entrada_tokens != null && tokensEntrada >= p.limiar_entrada_tokens;
}

/** Se o prompt passa do limiar de prompt longo e não há tarifa longa cadastrada, devolve o motivo do bloqueio. */
export function bloqueioDePreco(p: Preco, tokensEntrada: number): string | null {
  if (acimaDoLimiar(p, tokensEntrada) && (p.entrada_longa_usd_mtok == null || p.saida_longa_usd_mtok == null)) {
    return `Prompt de ~${tokensEntrada} tokens passa do limiar de prompt longo (${p.limiar_entrada_tokens}) e o modelo não tem tarifa longa cadastrada: bloqueado.`;
  }
  return null;
}

/** Custo em US$. Prompt longo: a requisição INTEIRA usa a tarifa longa. Sem tarifa longa cadastrada, devolve Infinity (nunca subestima). */
export function custo(p: Preco, tokensEntrada: number, tokensSaida: number): number {
  let ent = p.entrada_usd_mtok, sai = p.saida_usd_mtok;
  if (acimaDoLimiar(p, tokensEntrada)) {
    if (p.entrada_longa_usd_mtok == null || p.saida_longa_usd_mtok == null) return Number.POSITIVE_INFINITY;
    ent = p.entrada_longa_usd_mtok; sai = p.saida_longa_usd_mtok;
  }
  return (tokensEntrada * ent + tokensSaida * sai) / 1_000_000;
}

function gasto(db: Banco, where: string, desde: string | null, ...params: (string | number)[]): number {
  const janela = desde ? 'AND m.criado_em >= ?' : '';
  return (db.prepare(`SELECT COALESCE(SUM(COALESCE(m.custo_usd, m.custo_estimado_usd)), 0) AS t FROM mensagem m
                      JOIN sessao s ON s.id = m.sessao_id JOIN sala a ON a.id = s.sala_id
                      WHERE m.origem = 'real' AND m.status IN ('concluida','transmitindo','erro','cancelada') AND ${where} ${janela}`)
    .get(...params, ...(desde ? [desde] : [])) as { t: number }).t;
}

/**
 * Confere os três tetos (sessão, projeto/mês, provedor/mês) ANTES da chamada, somando o gasto já feito
 * com o custo máximo estimado desta chamada (entrada estimada + saída no teto de tokens).
 *
 * Teto efetivo = teto próprio da sessão/projeto/provedor (tela) OU, se não houver, o padrão do servidor (.env).
 * FAIL-CLOSED: teto efetivo ausente, inválido (NaN/negativo) ou estimativa não finita => BLOQUEIA.
 * Sessão: acumulado da sessão inteira. Projeto e provedor: acumulado do mês corrente (America/Sao_Paulo).
 */
export function conferirLimites(
  db: Banco, cfg: Pick<Configuracao, 'limiteSessaoUsd' | 'limiteProjetoMensalUsd' | 'limiteProvedorMensalUsd'>,
  a: { sessaoId: number; projetoId: number; provedorId: string; estimativa: number }, agoraMs = Date.now(),
): string | null {
  if (!Number.isFinite(a.estimativa) || a.estimativa < 0) return 'Custo estimado indeterminado: chamada bloqueada por segurança.';
  const s = db.prepare('SELECT limite_gasto_usd FROM sessao WHERE id = ?').get(a.sessaoId) as { limite_gasto_usd: number | null } | undefined;
  const p = db.prepare('SELECT limite_gasto_usd FROM projeto WHERE id = ?').get(a.projetoId) as { limite_gasto_usd: number | null } | undefined;
  const v = db.prepare('SELECT limite_gasto_usd FROM provedor WHERE id = ?').get(a.provedorId) as { limite_gasto_usd: number | null } | undefined;
  const mes = inicioDoMesSP(agoraMs);
  const checar: [string, string, number | null | undefined, number, () => number][] = [
    ['da sessão', 'CONSELHO_LIMITE_SESSAO_USD', s?.limite_gasto_usd, cfg.limiteSessaoUsd, () => gasto(db, 's.id = ?', null, a.sessaoId)],
    ['do projeto (mês)', 'CONSELHO_LIMITE_PROJETO_MES_USD', p?.limite_gasto_usd, cfg.limiteProjetoMensalUsd, () => gasto(db, 'a.projeto_id = ?', mes, a.projetoId)],
    ['do provedor (mês)', 'CONSELHO_LIMITE_PROVEDOR_MES_USD', v?.limite_gasto_usd, cfg.limiteProvedorMensalUsd, () => gasto(db, 'm.provedor_id = ?', mes, a.provedorId)],
  ];
  for (const [nome, variavel, proprio, padrao, atual] of checar) {
    const limite = proprio ?? padrao;
    if (typeof limite !== 'number' || !Number.isFinite(limite) || limite < 0) {
      return `Teto de gasto ${nome} indefinido ou inválido (verifique ${variavel} no .env): chamada bloqueada por segurança.`;
    }
    const g = atual();
    if (g + a.estimativa > limite) {
      return `Limite de gasto ${nome} (US$ ${limite.toFixed(4)}${proprio == null ? ', padrão do servidor' : ''}) seria ultrapassado: gasto US$ ${g.toFixed(4)} + estimativa US$ ${a.estimativa.toFixed(4)}.`;
    }
  }
  return null;
}
