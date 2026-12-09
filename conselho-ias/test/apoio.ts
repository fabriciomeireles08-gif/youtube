import { lerConfiguracao, type Configuracao } from '../src/config.ts';
import { abrirBanco, type Banco } from '../src/db.ts';
import { semear } from '../src/dominio/semente.ts';
import { Orquestrador } from '../src/orquestracao/conselho.ts';
import type { FabricaAdaptador, Provedor } from '../src/provedores/registro.ts';
import { ErroProvedor, type Adaptador, type PedidoModelo, type RespostaModelo } from '../src/provedores/tipos.ts';

export interface Chamada { provedor: string; modelo: string; pedido: PedidoModelo }

/** Adaptador falso: nunca acessa rede. Comportamento por provedor. */
export function fabricaFalsa(comportamento: Record<string, (p: PedidoModelo) => Promise<RespostaModelo>> = {}) {
  const chamadas: Chamada[] = [];
  const fabrica: FabricaAdaptador = (prov: Provedor): Adaptador => ({
    tipo: prov.tipo,
    async gerar(p) {
      chamadas.push({ provedor: prov.id, modelo: p.modelo, pedido: p });
      const f = comportamento[prov.id];
      if (f) return f(p);
      const texto = `Resposta real simulada de ${prov.id} (${p.modelo}).`;
      p.aoTexto(texto);
      return { texto, tokensEntrada: 1000, tokensSaida: 500 };
    },
  });
  return { fabrica, chamadas };
}

export const falhar = (tipo: 'limite' | 'rede' = 'rede') => async (): Promise<RespostaModelo> => { throw new ErroProvedor(tipo, 'falha simulada'); };

export function ambiente(opcoes: { env?: Record<string, string>; cfg?: Partial<Configuracao>; comportamento?: Record<string, (p: PedidoModelo) => Promise<RespostaModelo>> } = {}) {
  const db: Banco = abrirBanco(':memory:');
  semear(db);
  const cfg: Configuracao = { ...lerConfiguracao({}), atrasoDemonstracaoMs: 0, dirArquivos: '/tmp/conselho-teste-arquivos', ...opcoes.cfg };
  const env = { ...(opcoes.env ?? {}) };
  const { fabrica, chamadas } = fabricaFalsa(opcoes.comportamento);
  const orq = new Orquestrador(db, cfg, env, fabrica);
  const sessao = db.prepare(`INSERT INTO sessao (sala_id, titulo, criado_em, atualizado_em) VALUES (1, 'Teste', 'x', 'x')`).run();
  return { db, cfg, env, orq, chamadas, sessaoId: Number(sessao.lastInsertRowid) };
}

/** Conecta provedores "de verdade" (com o adaptador falso): chave + interruptor + autorização. */
export function conectar(db: Banco, ids: string[]) {
  for (const id of ids) db.prepare(`UPDATE provedor SET autorizado_em = '2026-12-09T00:00:00Z' WHERE id = ?`).run(id);
}

export const TODAS_CHAVES = { ANTHROPIC_API_KEY: 'sk-ant-teste-000000000000', OPENAI_API_KEY: 'sk-teste-0000000000000000', XAI_API_KEY: 'xai-teste-0000000000000000', GEMINI_API_KEY: 'AIza-teste' };

export function mensagens(db: Banco, execucaoId: number) {
  return db.prepare('SELECT * FROM mensagem WHERE execucao_id = ? ORDER BY id').all(execucaoId) as any[];
}
