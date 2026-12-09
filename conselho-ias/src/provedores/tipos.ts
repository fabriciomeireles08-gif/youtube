export interface MensagemModelo {
  papel: 'usuario' | 'assistente';
  texto: string;
}

export interface PedidoModelo {
  modelo: string;
  sistema: string;
  mensagens: MensagemModelo[];
  maxTokensSaida: number;
  sinal: AbortSignal;
  aoTexto: (delta: string) => void;
}

export interface RespostaModelo {
  texto: string;
  tokensEntrada?: number;
  tokensSaida?: number;
  aviso?: string;
}

/** Interface comum a todos os provedores: chamada com streaming, uso de tokens e erros classificados. */
export interface Adaptador {
  readonly tipo: string;
  gerar(pedido: PedidoModelo): Promise<RespostaModelo>;
}

export type TipoErro = 'autenticacao' | 'limite' | 'contexto' | 'tempo_esgotado' | 'cancelado' | 'rede' | 'recusa' | 'outro';

export class ErroProvedor extends Error {
  tipo: TipoErro;
  constructor(tipo: TipoErro, mensagem: string) {
    super(mensagem);
    this.tipo = tipo;
  }
}

/** Traduz erros dos SDKs (status HTTP, abort, rede) para a classificação comum. */
export function classificarErro(e: unknown, sinal?: AbortSignal): ErroProvedor {
  if (e instanceof ErroProvedor) return e;
  if (sinal?.aborted) return new ErroProvedor('cancelado', 'Interrompido pelo usuário.');
  const err = e as { status?: number; name?: string; message?: string; code?: string };
  const msg = String(err?.message ?? e);
  const status = err?.status;
  if (err?.name === 'AbortError' || /aborted|abort/i.test(err?.name ?? '')) return new ErroProvedor('cancelado', 'Interrompido.');
  if (status === 401 || status === 403) return new ErroProvedor('autenticacao', 'Chave recusada pelo provedor (verifique a configuração).');
  if (status === 429) return new ErroProvedor('limite', 'Limite de uso/taxa do provedor atingido.');
  if (status === 400 && /context|token|too long|length/i.test(msg)) return new ErroProvedor('contexto', 'Contexto excede o limite do modelo.');
  if (status === 408 || /timeout|timed out/i.test(msg)) return new ErroProvedor('tempo_esgotado', 'Tempo de resposta esgotado.');
  if (/ECONN|ENOTFOUND|fetch failed|network|socket/i.test(msg + (err?.code ?? ''))) return new ErroProvedor('rede', 'Falha de rede ao contatar o provedor.');
  return new ErroProvedor('outro', status ? `Erro ${status} do provedor.` : 'Erro inesperado do provedor.');
}
