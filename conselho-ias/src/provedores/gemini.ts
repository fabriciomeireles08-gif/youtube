import { GoogleGenAI } from '@google/genai';
import { classificarErro, type Adaptador, type PedidoModelo, type RespostaModelo } from './tipos.ts';

export class AdaptadorGemini implements Adaptador {
  readonly tipo = 'gemini';
  private cliente: GoogleGenAI;
  constructor(chave: string, cliente?: GoogleGenAI) {
    this.cliente = cliente ?? new GoogleGenAI({ apiKey: chave });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const stream: any = await this.cliente.models.generateContentStream({
        model: p.modelo,
        contents: p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'model', parts: [{ text: m.texto }] })),
        config: { systemInstruction: p.sistema, maxOutputTokens: p.maxTokensSaida, abortSignal: p.sinal },
      });
      let texto = '';
      let uso: any;
      for await (const ch of stream as AsyncIterable<any>) {
        const t = ch.text;
        if (t) {
          texto += t;
          p.aoTexto(t);
        }
        if (ch.usageMetadata) uso = ch.usageMetadata;
      }
      return { texto, tokensEntrada: uso?.promptTokenCount, tokensSaida: uso?.candidatesTokenCount };
    } catch (e) {
      throw classificarErro(e, p.sinal);
    }
  }
}
