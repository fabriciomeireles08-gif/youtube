import OpenAI from 'openai';
import { classificarErro, type Adaptador, type PedidoModelo, type RespostaModelo } from './tipos.ts';

/** OpenAI e xAI (Grok) pela Responses API com streaming. xAI usa o mesmo SDK com base_url própria. */
export class AdaptadorResponses implements Adaptador {
  readonly tipo: string;
  private cliente: OpenAI;
  constructor(tipo: 'openai' | 'xai', chave: string, baseURL?: string | null, cliente?: OpenAI) {
    this.tipo = tipo;
    this.cliente = cliente ?? new OpenAI({ apiKey: chave, baseURL: baseURL || undefined, maxRetries: 0, timeout: 10 * 60_000 });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const stream: any = await this.cliente.responses.create(
        {
          model: p.modelo,
          instructions: p.sistema,
          input: p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'assistant', content: m.texto })),
          max_output_tokens: p.maxTokensSaida,
          stream: true,
        } as never,
        { signal: p.sinal },
      );
      let texto = '';
      let uso: any;
      let incompleto = false;
      for await (const ev of stream as AsyncIterable<any>) {
        if (ev.type === 'response.output_text.delta') {
          texto += ev.delta;
          p.aoTexto(ev.delta);
        } else if (ev.type === 'response.completed') {
          uso = ev.response?.usage;
        } else if (ev.type === 'response.incomplete') {
          uso = ev.response?.usage;
          incompleto = true;
        } else if (ev.type === 'response.failed' || ev.type === 'error') {
          throw Object.assign(new Error(ev.response?.error?.message ?? ev.message ?? 'falha'), { status: ev.response?.error?.code === 'rate_limit_exceeded' ? 429 : undefined });
        }
      }
      return {
        texto,
        tokensEntrada: uso?.input_tokens,
        tokensSaida: uso?.output_tokens,
        aviso: incompleto ? 'Resposta incompleta (limite de saída ou filtro do provedor).' : undefined,
      };
    } catch (e) {
      throw classificarErro(e, p.sinal);
    }
  }
}

/** Provedores compatíveis com Chat Completions (ex.: modelos locais, outros fornecedores). */
export class AdaptadorCompativel implements Adaptador {
  readonly tipo = 'openai_compat';
  private cliente: OpenAI;
  constructor(chave: string, baseURL: string, cliente?: OpenAI) {
    this.cliente = cliente ?? new OpenAI({ apiKey: chave || 'sem-chave', baseURL, maxRetries: 0, timeout: 10 * 60_000 });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const stream: any = await this.cliente.chat.completions.create(
        {
          model: p.modelo,
          messages: [
            { role: 'system', content: p.sistema },
            ...p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'assistant', content: m.texto })),
          ],
          max_tokens: p.maxTokensSaida,
          stream: true,
          stream_options: { include_usage: true },
        } as never,
        { signal: p.sinal },
      );
      let texto = '';
      let uso: any;
      for await (const ch of stream as AsyncIterable<any>) {
        const d = ch.choices?.[0]?.delta?.content;
        if (d) {
          texto += d;
          p.aoTexto(d);
        }
        if (ch.usage) uso = ch.usage;
      }
      return { texto, tokensEntrada: uso?.prompt_tokens, tokensSaida: uso?.completion_tokens };
    } catch (e) {
      throw classificarErro(e, p.sinal);
    }
  }
}
