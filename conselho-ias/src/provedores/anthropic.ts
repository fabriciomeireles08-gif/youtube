import Anthropic from '@anthropic-ai/sdk';
import { classificarErro, ErroProvedor, type Adaptador, type PedidoModelo, type RespostaModelo } from './tipos.ts';

/**
 * Modelos em que mantemos o esforço de raciocínio "medium" (comportamento herdado do MVP).
 *
 * FALLBACK SERVER-SIDE DESATIVADO (decisão de custo): com `fallbacks: "default"` a Anthropic reenvia uma requisição recusada
 * para OUTRO modelo dentro da mesma chamada, cobrado pelo preço dele, o que escaparia do preço cadastrado e do teto de gasto
 * checado antes da chamada. Recusa agora vira erro "recusa" visível (stop_reason "refusal"), e o usuário decide retomar.
 * Reativar exige registrar o modelo que respondeu e cobrar pelo preço dele (bloqueando se não houver preço).
 */
const ESFORCO_MEDIO = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5']);
export class AdaptadorAnthropic implements Adaptador {
  readonly tipo = 'anthropic';
  private cliente: Anthropic;
  constructor(chave: string, cliente?: Anthropic) {
    this.cliente = cliente ?? new Anthropic({ apiKey: chave, maxRetries: 0, timeout: 10 * 60_000 });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const corpo: Record<string, unknown> = {
        model: p.modelo,
        max_tokens: p.maxTokensSaida,
        system: p.sistema,
        messages: p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'assistant', content: m.texto })),
      };
      if (ESFORCO_MEDIO.has(p.modelo)) corpo.output_config = { effort: 'medium' };
      const stream = this.cliente.beta.messages.stream(corpo as never, { signal: p.sinal });
      let texto = '';
      for await (const ev of stream as AsyncIterable<any>) {
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
          texto += ev.delta.text;
          p.aoTexto(ev.delta.text);
        }
      }
      const final: any = await (stream as any).finalMessage();
      if (final?.stop_reason === 'refusal') throw new ErroProvedor('recusa', 'O modelo recusou a solicitação.');
      return {
        texto,
        tokensEntrada: final?.usage?.input_tokens,
        tokensSaida: final?.usage?.output_tokens,
        aviso: final?.stop_reason === 'max_tokens' ? 'Resposta cortada no limite de tokens de saída.' : undefined,
      };
    } catch (e) {
      throw classificarErro(e, p.sinal);
    }
  }
}
