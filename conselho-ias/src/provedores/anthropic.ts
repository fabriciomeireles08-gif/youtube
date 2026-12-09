import Anthropic from '@anthropic-ai/sdk';
import { classificarErro, ErroProvedor, type Adaptador, type PedidoModelo, type RespostaModelo } from './tipos.ts';

/** Modelos que aceitam o fallback de recusa no servidor (server-side fallback). */
const COM_FALLBACK = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5']);

export class AdaptadorAnthropic implements Adaptador {
  readonly tipo = 'anthropic';
  private cliente: Anthropic;
  constructor(chave: string, cliente?: Anthropic) {
    this.cliente = cliente ?? new Anthropic({ apiKey: chave, maxRetries: 2, timeout: 10 * 60_000 });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const corpo: Record<string, unknown> = {
        model: p.modelo,
        max_tokens: p.maxTokensSaida,
        system: p.sistema,
        messages: p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'assistant', content: m.texto })),
      };
      if (COM_FALLBACK.has(p.modelo)) {
        corpo.betas = ['server-side-fallback-2026-07-01'];
        corpo.fallbacks = 'default';
        corpo.output_config = { effort: 'medium' };
      }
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
