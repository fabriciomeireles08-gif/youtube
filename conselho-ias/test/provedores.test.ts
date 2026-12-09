import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdaptadorAnthropic } from '../src/provedores/anthropic.ts';
import { AdaptadorGemini } from '../src/provedores/gemini.ts';
import { AdaptadorCompativel, AdaptadorResponses } from '../src/provedores/openai.ts';
import { classificarErro } from '../src/provedores/tipos.ts';

async function* gerar<T>(itens: T[]) { for (const i of itens) yield i; }
const pedido = (deltas: string[]) => ({
  modelo: 'm', sistema: 'sys', mensagens: [{ papel: 'usuario' as const, texto: 'oi' }], maxTokensSaida: 100,
  sinal: new AbortController().signal, aoTexto: (d: string) => deltas.push(d),
});

test('Anthropic: streaming de texto, uso de tokens, sem fallback server-side e recusa tratada', async () => {
  let corpo: any;
  const fake: any = { beta: { messages: { stream: (c: any) => { corpo = c; const s: any = gerar([
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Olá ' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'mundo' } },
  ]); s.finalMessage = async () => ({ stop_reason: 'end_turn', usage: { input_tokens: 12, output_tokens: 3 } }); return s; } } } };
  const deltas: string[] = [];
  const r = await new AdaptadorAnthropic('k', fake).gerar({ ...pedido(deltas), modelo: 'claude-opus-5-5' });
  assert.equal(r.texto, 'Olá mundo');
  assert.deepEqual(deltas, ['Olá ', 'mundo']);
  assert.equal(r.tokensEntrada, 12);
  // Entrega 2: fallback server-side DESATIVADO (outro modelo responderia cobrado fora do preço/teto cadastrado).
  assert.equal(corpo.fallbacks, undefined);
  assert.equal(corpo.betas, undefined);
  assert.deepEqual(corpo.output_config, { effort: 'medium' });
  assert.equal(corpo.system, 'sys');

  const recusa: any = { beta: { messages: { stream: () => { const s: any = gerar([]); s.finalMessage = async () => ({ stop_reason: 'refusal' }); return s; } } } };
  await assert.rejects(new AdaptadorAnthropic('k', recusa).gerar(pedido([])), (e: any) => e.tipo === 'recusa');
});

test('OpenAI/xAI (Responses API): deltas, uso e falha', async () => {
  const fake: any = { responses: { create: async () => gerar([
    { type: 'response.output_text.delta', delta: 'A' }, { type: 'response.output_text.delta', delta: 'B' },
    { type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 2 } } },
  ]) } };
  const r = await new AdaptadorResponses('xai', 'k', null, fake).gerar(pedido([]));
  assert.deepEqual([r.texto, r.tokensEntrada, r.tokensSaida], ['AB', 5, 2]);
  const falha: any = { responses: { create: async () => { throw Object.assign(new Error('Incorrect API key sk-abcdefghijklmnopqrstuv'), { status: 401 }); } } };
  await assert.rejects(new AdaptadorResponses('openai', 'k', null, falha).gerar(pedido([])), (e: any) => e.tipo === 'autenticacao' && !e.message.includes('sk-'));
});

test('Compatível (Chat Completions) e Gemini: deltas e uso', async () => {
  const chat: any = { chat: { completions: { create: async () => gerar([
    { choices: [{ delta: { content: 'x' } }] }, { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1 } },
  ]) } } };
  const r1 = await new AdaptadorCompativel('', 'http://localhost:11434/v1', chat).gerar(pedido([]));
  assert.deepEqual([r1.texto, r1.tokensEntrada], ['x', 3]);
  const gem: any = { models: { generateContentStream: async () => gerar([{ text: 'G' }, { text: 'em', usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2 } }]) } };
  const r2 = await new AdaptadorGemini('k', gem).gerar(pedido([]));
  assert.deepEqual([r2.texto, r2.tokensSaida], ['Gem', 2]);
});

test('Classificação de erros comum a todos os provedores', () => {
  assert.equal(classificarErro({ status: 429 }).tipo, 'limite');
  assert.equal(classificarErro({ status: 400, message: 'prompt is too long: context' }).tipo, 'contexto');
  assert.equal(classificarErro(new Error('fetch failed')).tipo, 'rede');
  const c = new AbortController(); c.abort();
  assert.equal(classificarErro(new Error('x'), c.signal).tipo, 'cancelado');
});
