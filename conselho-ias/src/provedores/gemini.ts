import { GoogleGenAI } from '@google/genai';
import { classificarErro, type Adaptador, type PedidoModelo, type RespostaModelo } from './tipos.ts';

export class AdaptadorGemini implements Adaptador {
  readonly tipo = 'gemini';
  private cliente: GoogleGenAI;
  constructor(chave: string, cliente?: GoogleGenAI) {
    // Sem retentativas ocultas: `attempts: 1` = só a chamada original (o SDK usaria 5 se retryOptions fosse definido sem isso).
    this.cliente = cliente ?? new GoogleGenAI({ apiKey: chave, httpOptions: { retryOptions: { attempts: 1 } } });
  }

  async gerar(p: PedidoModelo): Promise<RespostaModelo> {
    try {
      const stream: any = await this.cliente.models.generateContentStream({
        model: p.modelo,
        contents: p.mensagens.map((m) => ({ role: m.papel === 'usuario' ? 'user' : 'model', parts: [{ text: m.texto }] })),
        // automaticContinuation: false — o SDK retomaria streams interrompidos com novas requisições (cobradas) sem passar pelo orçamento.
        config: { systemInstruction: p.sistema, maxOutputTokens: p.maxTokensSaida, abortSignal: p.sinal, automaticContinuation: false },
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
      // Cobrança (doc oficial): saída = tokens da resposta (candidatesTokenCount) + tokens de raciocínio (thoughtsTokenCount),
      // que o SDK devolve em campo separado. Entrada inclui o resultado de ferramentas, se houver.
      const temUso = uso?.promptTokenCount !== undefined || uso?.candidatesTokenCount !== undefined || uso?.thoughtsTokenCount !== undefined;
      return {
        texto,
        tokensEntrada: temUso ? (uso?.promptTokenCount ?? 0) + (uso?.toolUsePromptTokenCount ?? 0) : undefined,
        tokensSaida: temUso ? (uso?.candidatesTokenCount ?? 0) + (uso?.thoughtsTokenCount ?? 0) : undefined,
      };
    } catch (e) {
      throw classificarErro(e, p.sinal);
    }
  }
}
