import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { verificarNode } from '../scripts/verificar-node.mjs';
import { LIMITES_PADRAO, lerConfiguracao } from '../src/config.ts';
import { abrirBanco } from '../src/db.ts';
import { definirPreco } from '../src/dominio/configuracao.ts';
import { bloqueioDePreco, conferirLimites, custo, hojeSP, inicioDoMesSP, preco } from '../src/dominio/orcamento.ts';
import { semear } from '../src/dominio/semente.ts';
import { criarApp } from '../src/http/app.ts';
import { Orquestrador } from '../src/orquestracao/conselho.ts';
import { AdaptadorAnthropic } from '../src/provedores/anthropic.ts';
import { AdaptadorGemini } from '../src/provedores/gemini.ts';
import { AdaptadorCompativel, AdaptadorResponses } from '../src/provedores/openai.ts';
import { definirSenha, entrar } from '../src/seguranca/auth.ts';
import { origemDoCliente } from '../src/seguranca/origem.ts';
import { ambiente, conectar, fabricaFalsa, mensagens, TODAS_CHAVES } from './apoio.ts';

const TODOS = ['anthropic', 'openai', 'xai', 'gemini'];
const real = (extra: Record<string, unknown> = {}) => ({ env: { ...TODAS_CHAVES }, cfg: { permitirChamadasPagas: true, ...extra } as any });

/** Insere uma mensagem real já concluída com custo conhecido (gasto histórico). */
function gastar(db: any, sessaoId: number, usd: number, provedor = 'openai', criadoEm = new Date().toISOString()) {
  db.prepare(`INSERT INTO mensagem (sessao_id, etapa, rodada, autor, agente_nome, provedor_id, modelo, origem, status, conteudo, custo_usd, chave_idempotencia, criado_em, concluido_em)
              VALUES (?, 'resposta', 1, 'gpt', 'GPT', ?, 'gpt-6.2-sol', 'real', 'concluida', 'x', ?, ?, ?, ?)`)
    .run(sessaoId, provedor, usd, `hist${Math.random()}`, criadoEm, criadoEm);
}
const chamarGpt = async (a: ReturnType<typeof ambiente>) => {
  const { execucaoId } = a.orq.enviar(a.sessaoId, { texto: 'x', modo: 'individual', agente: 'gpt' });
  await a.orq.aguardar(execucaoId);
  return mensagens(a.db, execucaoId).find((m) => m.autor === 'gpt')!;
};

// ───────────── #8 Tetos padrão (fail-closed) ─────────────

test('Tetos padrão: sessão US$ 1, projeto US$ 10/mês, provedor US$ 20/mês; configuráveis por .env', () => {
  const c = lerConfiguracao({});
  assert.deepEqual([c.limiteSessaoUsd, c.limiteProjetoMensalUsd, c.limiteProvedorMensalUsd], [1, 10, 20]);
  assert.deepEqual(LIMITES_PADRAO, { sessao: 1, projetoMensal: 10, provedorMensal: 20 });
  const e = lerConfiguracao({ CONSELHO_LIMITE_SESSAO_USD: '2,5', CONSELHO_LIMITE_PROJETO_MES_USD: '30', CONSELHO_LIMITE_PROVEDOR_MES_USD: '50' });
  assert.deepEqual([e.limiteSessaoUsd, e.limiteProjetoMensalUsd, e.limiteProvedorMensalUsd], [2.5, 30, 50]);
  for (const ruim of ['abc', '-1', 'NaN', 'Infinity']) assert.ok(Number.isNaN(lerConfiguracao({ CONSELHO_LIMITE_SESSAO_USD: ruim }).limiteSessaoUsd), ruim);
  assert.equal(lerConfiguracao({ CONSELHO_LIMITE_SESSAO_USD: '' }).limiteSessaoUsd, 1);
});

test('Sem teto próprio, vale o padrão: sessão com US$ 0,995 gastos bloqueia a próxima chamada real', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  gastar(a.db, a.sessaoId, 0.995);
  const m = await chamarGpt(a);
  assert.equal(m.status, 'bloqueada');
  assert.match(m.erro, /da sessão.*padrão do servidor/);
  assert.equal(a.chamadas.length, 0, 'nenhuma chamada paga saiu');
});

test('Teto próprio (tela) prevalece sobre o padrão; teto 0 bloqueia tudo', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  gastar(a.db, a.sessaoId, 0.995);
  a.db.prepare('UPDATE sessao SET limite_gasto_usd = 5 WHERE id = ?').run(a.sessaoId);
  assert.equal((await chamarGpt(a)).status, 'concluida');
  a.db.prepare('UPDATE sessao SET limite_gasto_usd = 0 WHERE id = ?').run(a.sessaoId);
  const bloqueada = await chamarGpt(a);
  assert.equal(bloqueada.status, 'bloqueada');
  assert.doesNotMatch(bloqueada.erro, /padrão do servidor/);
});

test('Projeto: teto mensal — gasto deste mês bloqueia; gasto do mês passado não conta', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  a.db.prepare('UPDATE sessao SET limite_gasto_usd = 1000 WHERE id = ?').run(a.sessaoId);
  gastar(a.db, a.sessaoId, 9.99, 'xai', new Date(Date.now() - 40 * 86400_000).toISOString());
  assert.equal((await chamarGpt(a)).status, 'concluida', 'gasto de 40 dias atrás não conta no mês');
  gastar(a.db, a.sessaoId, 9.99, 'xai');
  const m = await chamarGpt(a);
  assert.equal(m.status, 'bloqueada');
  assert.match(m.erro, /do projeto \(mês\).*padrão do servidor/);
});

test('Provedor: teto mensal padrão (US$ 20) bloqueia só aquele provedor', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  a.db.prepare('UPDATE sessao SET limite_gasto_usd = 1000 WHERE id = 1 OR id = ?').run(a.sessaoId);
  a.db.prepare('UPDATE projeto SET limite_gasto_usd = 1000').run();
  gastar(a.db, a.sessaoId, 19.99, 'openai');
  const m = await chamarGpt(a);
  assert.equal(m.status, 'bloqueada');
  assert.match(m.erro, /do provedor \(mês\)/);
  const { execucaoId } = a.orq.enviar(a.sessaoId, { texto: 'x', modo: 'individual', agente: 'grok' });
  await a.orq.aguardar(execucaoId);
  assert.equal(mensagens(a.db, execucaoId).find((x) => x.autor === 'grok')!.status, 'concluida', 'outro provedor segue livre');
});

test('Fail-closed: teto indefinido/inválido (NaN no .env) BLOQUEIA em vez de liberar', async () => {
  for (const campo of ['limiteSessaoUsd', 'limiteProjetoMensalUsd', 'limiteProvedorMensalUsd']) {
    const a = ambiente(real({ [campo]: Number.NaN }));
    conectar(a.db, TODOS);
    const m = await chamarGpt(a);
    assert.equal(m.status, 'bloqueada', campo);
    assert.match(m.erro, /indefinido ou inválido \(verifique CONSELHO_LIMITE_/, campo);
    assert.equal(a.chamadas.length, 0, campo);
  }
  const { db } = ambiente();
  const semNada: any = { limiteSessaoUsd: undefined, limiteProjetoMensalUsd: 10, limiteProvedorMensalUsd: 20 };
  assert.match(conferirLimites(db, semNada, { sessaoId: 1, projetoId: 1, provedorId: 'openai', estimativa: 0.01 })!, /indefinido/);
  assert.match(conferirLimites(db, lerConfiguracao({}), { sessaoId: 1, projetoId: 1, provedorId: 'openai', estimativa: Number.POSITIVE_INFINITY })!, /indeterminado/);
});

test('Janela mensal usa o fuso de São Paulo (virada de mês às 03:00 UTC)', () => {
  assert.equal(inicioDoMesSP(Date.parse('2026-12-01T02:30:00Z')), '2026-11-01T03:00:00.000Z', 'ainda é 30/11 em SP');
  assert.equal(inicioDoMesSP(Date.parse('2026-12-01T03:00:00Z')), '2026-12-01T03:00:00.000Z');
  assert.equal(hojeSP(Date.parse('2027-01-01T02:59:59Z')), '2026-12-31');
});

// ───────────── #8 Prompt longo ─────────────

test('Semente: tarifa de prompt longo (OpenAI >272k, xAI >=200k) e custo usa a tarifa longa na requisição inteira', () => {
  const { db } = ambiente();
  const sol = preco(db, 'openai', 'gpt-6.2-sol')!;
  assert.equal(custo(sol, 272_000, 1000), (272_000 * 2 + 1000 * 10) / 1e6, '272.000 ainda é tarifa normal');
  assert.equal(custo(sol, 272_001, 1000), (272_001 * 4 + 1000 * 15) / 1e6, '>272.000 usa a longa (entrada e saída)');
  const grok = preco(db, 'xai', 'grok-4.7')!;
  assert.equal(custo(grok, 199_999, 100), (199_999 * 2 + 100 * 6) / 1e6);
  assert.equal(custo(grok, 200_000, 100), (200_000 * 4 + 100 * 12) / 1e6);
  assert.equal(preco(db, 'openai', 'gpt-5.3-codex')!.limiar_entrada_tokens, null);
});

test('Limiar sem tarifa longa: custo indeterminado e chamada BLOQUEADA; com tarifa longa o teto usa a tarifa longa', async () => {
  const sem = { entrada_usd_mtok: 1, saida_usd_mtok: 1, limiar_entrada_tokens: 100, entrada_longa_usd_mtok: null, saida_longa_usd_mtok: null };
  assert.equal(custo(sem, 150, 10), Number.POSITIVE_INFINITY);
  assert.match(bloqueioDePreco(sem, 150)!, /sem tarifa longa|não tem tarifa longa/);
  assert.equal(bloqueioDePreco(sem, 99), null);

  const a = ambiente(real());
  conectar(a.db, TODOS);
  a.db.prepare(`UPDATE modelo_preco SET limiar_entrada_tokens = 1, entrada_longa_usd_mtok = NULL, saida_longa_usd_mtok = NULL WHERE modelo = 'gpt-6.2-sol'`).run();
  const m = await chamarGpt(a);
  assert.equal(m.status, 'bloqueada');
  assert.match(m.erro, /tarifa longa/);
  assert.equal(a.chamadas.length, 0);

  const b = ambiente(real());
  conectar(b.db, TODOS);
  b.db.prepare(`UPDATE modelo_preco SET limiar_entrada_tokens = 1, entrada_longa_usd_mtok = 2000, saida_longa_usd_mtok = 2000 WHERE modelo = 'gpt-6.2-sol'`).run();
  const m2 = await chamarGpt(b);
  assert.equal(m2.status, 'bloqueada');
  assert.match(m2.erro, /Limite de gasto da sessão/, 'estimativa com tarifa longa estoura o teto');
});

// ───────────── #4 Retentativas e fallback ─────────────

test('SDKs: nenhuma retentativa oculta (maxRetries 0) e Gemini sem retentativa/continuação automática', async () => {
  assert.equal((new AdaptadorAnthropic('k') as any).cliente.maxRetries, 0);
  assert.equal((new AdaptadorResponses('openai', 'k') as any).cliente.maxRetries, 0);
  assert.equal((new AdaptadorResponses('xai', 'k', 'https://api.x.ai/v1') as any).cliente.maxRetries, 0);
  assert.equal((new AdaptadorCompativel('k', 'https://api.groq.com/openai/v1') as any).cliente.maxRetries, 0);
  const g: any = new AdaptadorGemini('k');
  assert.equal(g.cliente.apiClient.clientOptions.httpOptions.retryOptions.attempts, 1);
  let config: any;
  const fake: any = { models: { generateContentStream: async (c: any) => { config = c.config; return (async function* () { yield { text: 'x' }; })(); } } };
  await new AdaptadorGemini('k', fake).gerar({ modelo: 'm', sistema: 's', mensagens: [], maxTokensSaida: 10, sinal: new AbortController().signal, aoTexto: () => {} });
  assert.equal(config.automaticContinuation, false);
});

test('Anthropic: sem fallback server-side em nenhum modelo (nem beta, nem fallbacks)', async () => {
  for (const modelo of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
    let corpo: any;
    const fake: any = { beta: { messages: { stream: (c: any) => { corpo = c; const s: any = (async function* () {})(); s.finalMessage = async () => ({ stop_reason: 'end_turn', usage: {} }); return s; } } } };
    await new AdaptadorAnthropic('k', fake).gerar({ modelo, sistema: 's', mensagens: [], maxTokensSaida: 10, sinal: new AbortController().signal, aoTexto: () => {} });
    assert.equal('fallbacks' in corpo, false, modelo);
    assert.equal('betas' in corpo, false, modelo);
  }
});

test('Falha de rede NÃO é repetida sozinha: uma única chamada; retomar é decisão explícita (chave #2)', async () => {
  let n = 0;
  const a = ambiente({ ...real(), comportamento: { openai: async () => { n++; throw Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' }); } } });
  conectar(a.db, TODOS);
  const m = await chamarGpt(a);
  assert.equal(m.status, 'erro');
  assert.equal(n, 1);
});

// ───────────── #5 Gemini: tokens de raciocínio ─────────────

test('Gemini: tokens de saída = resposta + raciocínio (thoughtsTokenCount); entrada inclui ferramentas', async () => {
  const fake: any = { models: { generateContentStream: async () => (async function* () {
    yield { text: 'a' };
    yield { text: 'b', usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500, thoughtsTokenCount: 2000, totalTokenCount: 3500 } };
  })() } };
  const r = await new AdaptadorGemini('k', fake).gerar({ modelo: 'm', sistema: 's', mensagens: [], maxTokensSaida: 10, sinal: new AbortController().signal, aoTexto: () => {} });
  assert.deepEqual([r.texto, r.tokensEntrada, r.tokensSaida], ['ab', 1000, 2500]);
  const semRaciocinio: any = { models: { generateContentStream: async () => (async function* () { yield { text: 'x', usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }; })() } };
  const r2 = await new AdaptadorGemini('k', semRaciocinio).gerar({ modelo: 'm', sistema: 's', mensagens: [], maxTokensSaida: 10, sinal: new AbortController().signal, aoTexto: () => {} });
  assert.deepEqual([r2.tokensEntrada, r2.tokensSaida], [10, 5]);
  const semUso: any = { models: { generateContentStream: async () => (async function* () { yield { text: 'x' }; })() } };
  const r3 = await new AdaptadorGemini('k', semUso).gerar({ modelo: 'm', sistema: 's', mensagens: [], maxTokensSaida: 10, sinal: new AbortController().signal, aoTexto: () => {} });
  assert.deepEqual([r3.tokensEntrada, r3.tokensSaida], [undefined, undefined]);
});

test('Gemini no orquestrador: custo real cobra raciocínio (1000 in, 500 resp + 2000 raciocínio)', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  a.db.prepare("UPDATE agente SET ativo = 1 WHERE id = 'gemini'").run();
  const fake: any = { models: { generateContentStream: async () => (async function* () {
    yield { text: 'ok', usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500, thoughtsTokenCount: 2000 } };
  })() } };
  const fabrica = (p: any, chave: string) => (p.tipo === 'gemini' ? new AdaptadorGemini(chave, fake) : fabricaFalsa().fabrica(p, chave));
  const orq = new Orquestrador(a.db, a.cfg, a.env, fabrica as any);
  const { execucaoId } = orq.enviar(a.sessaoId, { texto: 'x', modo: 'individual', agente: 'gemini' });
  await orq.aguardar(execucaoId);
  const m = mensagens(a.db, execucaoId).find((x) => x.autor === 'gemini')!;
  assert.equal(m.status, 'concluida');
  assert.deepEqual([m.tokens_entrada, m.tokens_saida], [1000, 2500]);
  const p = preco(a.db, 'gemini', 'gemini-3.8-flash')!;
  assert.ok(Math.abs(m.custo_usd - (1000 * p.entrada_usd_mtok + 2500 * p.saida_usd_mtok) / 1e6) < 1e-12);
});

// ───────────── Preços com vigência ─────────────

test('Vigência: Gemini 3.8 Flash muda de US$ 0,75/3,75 para 1,50/7,50 em 01/01/2027 (fuso de São Paulo)', () => {
  const { db } = ambiente();
  const em = (iso: string) => preco(db, 'gemini', 'gemini-3.8-flash', Date.parse(iso))!;
  assert.deepEqual([em('2026-12-09T12:00:00-03:00').entrada_usd_mtok, em('2026-12-09T12:00:00-03:00').saida_usd_mtok], [0.75, 3.75]);
  assert.deepEqual([em('2026-12-31T23:59:00-03:00').entrada_usd_mtok, em('2026-12-31T23:59:00-03:00').saida_usd_mtok], [0.75, 3.75]);
  assert.deepEqual([em('2027-01-01T00:00:00-03:00').entrada_usd_mtok, em('2027-01-01T00:00:00-03:00').saida_usd_mtok], [1.5, 7.5]);
  const linhas = db.prepare("SELECT vigente_de, vigente_ate, confianca, fonte FROM modelo_preco WHERE modelo = 'gemini-3.8-flash' ORDER BY vigente_de").all() as any[];
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].vigente_ate, '2026-12-31');
  assert.equal(linhas[1].confianca, 'secundaria');
  assert.match(linhas[1].fonte, /SECUND[ÁA]RIA.*Hipótese/i);
  const oficial = db.prepare("SELECT confianca FROM modelo_preco WHERE modelo = 'claude-opus-5-5'").get() as any;
  assert.equal(oficial.confianca, 'oficial');
});

test('Vigência: sem preço vigente na data = sem preço (uso real bloqueado); semear é idempotente', async () => {
  const a = ambiente(real());
  conectar(a.db, TODOS);
  a.db.prepare("UPDATE modelo_preco SET vigente_de = '2999-01-01' WHERE modelo = 'gpt-6.2-sol'").run();
  const m = await chamarGpt(a);
  assert.equal(m.status, 'bloqueada');
  assert.match(m.erro, /Preço vigente/);
  const { db } = ambiente();
  const antes = db.prepare('SELECT * FROM modelo_preco ORDER BY 1,2,vigente_de').all();
  semear(db); semear(db);
  assert.deepEqual(db.prepare('SELECT * FROM modelo_preco ORDER BY 1,2,vigente_de').all(), antes, 'semear não duplica nem sobrescreve');
});

test('definirPreco: período novo convive com o antigo; datas e prompt longo validados', () => {
  const { db } = ambiente();
  definirPreco(db, 'openai', { modelo: 'gpt-6.2-sol', entrada_usd_mtok: 3, saida_usd_mtok: 12, vigente_de: '2027-03-01', fonte: 'teste' });
  assert.equal(preco(db, 'openai', 'gpt-6.2-sol', Date.parse('2027-02-28T12:00:00-03:00'))!.entrada_usd_mtok, 2);
  assert.equal(preco(db, 'openai', 'gpt-6.2-sol', Date.parse('2027-03-01T12:00:00-03:00'))!.entrada_usd_mtok, 3);
  const ruins: Record<string, unknown>[] = [
    { vigente_de: '01/03/2027' }, { vigente_de: '2027-03-01', vigente_ate: '2027-02-01' }, { vigente_ate: '2027-13-45' },
    { entrada_longa_usd_mtok: 5 }, { confianca: 'chute' }, { limiar_entrada_tokens: 0 },
  ];
  for (const r of ruins) assert.throws(() => definirPreco(db, 'openai', { modelo: 'x', entrada_usd_mtok: 1, saida_usd_mtok: 1, ...r }), (e: any) => e.status === 400, JSON.stringify(r));
  definirPreco(db, 'openai', { modelo: 'x', entrada_usd_mtok: 1, saida_usd_mtok: 2, limiar_entrada_tokens: 1000, entrada_longa_usd_mtok: 2, saida_longa_usd_mtok: 4, confianca: 'hipotese' });
  assert.equal(preco(db, 'openai', 'x')!.saida_longa_usd_mtok, 4);
});

test('Migração 003 preserva os preços existentes (tabela recriada) e cria login_tentativa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig003-'));
  const arquivo = path.join(dir, 'v2.db');
  const bruto = new DatabaseSync(arquivo);
  const mig = path.resolve('src/migrations');
  bruto.exec('CREATE TABLE migracao (nome TEXT PRIMARY KEY, aplicada_em TEXT NOT NULL)');
  for (const f of ['001_inicial.sql', '002_imutabilidade_mensagem_sintese.sql']) {
    bruto.exec(fs.readFileSync(path.join(mig, f), 'utf8'));
    bruto.prepare('INSERT INTO migracao VALUES (?, ?)').run(f, 'x');
  }
  bruto.prepare(`INSERT INTO provedor (id, nome, tipo, variavel_chave, criado_em) VALUES ('openai', 'OpenAI', 'openai', 'OPENAI_API_KEY', 'x')`).run();
  bruto.prepare(`INSERT INTO modelo_preco VALUES ('openai', 'gpt-6.2-sol', 2, 10, 'fonte antiga', '2026-12-09')`).run();
  bruto.close();
  const db = abrirBanco(arquivo);
  const r = db.prepare("SELECT * FROM modelo_preco WHERE modelo = 'gpt-6.2-sol'").get() as any;
  assert.deepEqual([r.entrada_usd_mtok, r.saida_usd_mtok, r.fonte, r.vigente_de, r.vigente_ate, r.confianca], [2, 10, 'fonte antiga', '2000-01-01', null, 'oficial']);
  semear(db); // completa a tarifa longa e o período do Gemini sem sobrescrever o que existe
  const apos = db.prepare("SELECT limiar_entrada_tokens, entrada_longa_usd_mtok, fonte FROM modelo_preco WHERE modelo = 'gpt-6.2-sol'").get() as any;
  assert.deepEqual([apos.limiar_entrada_tokens, apos.entrada_longa_usd_mtok, apos.fonte], [272001, 4, 'fonte antiga']);
  assert.ok(db.prepare('SELECT 1 FROM login_tentativa').all() !== undefined);
  db.close();
});

// ───────────── #12 Node travado ─────────────

test('Node: faixa estrita (>=22.18.0 <25), .nvmrc e engine-strict; mensagens claras', () => {
  assert.equal(verificarNode('22.18.0', { typescript: 'strip' }).ok, true);
  assert.equal(verificarNode('24.22.1', { typescript: 'strip' }).ok, true);
  for (const v of ['22.17.9', '22.0.0', '20.19.0', '18.20.0']) {
    const r = verificarNode(v, { typescript: 'strip' });
    assert.equal(r.ok, false, v);
    assert.match(r.mensagem, /antigo demais.*22\.18\.0.*\.nvmrc/s);
  }
  for (const v of ['25.0.0', '26.1.0']) {
    const r = verificarNode(v, { typescript: 'strip' });
    assert.equal(r.ok, false, v);
    assert.match(r.mensagem, /não foi testado.*22\.18\.0 a 24\.x/s);
  }
  assert.match(verificarNode('24.22.1', { typescript: false }).mensagem, /TypeScript/);
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkg.engines.node, '>=22.18.0 <25');
  assert.equal(verificarNode(fs.readFileSync('.nvmrc', 'utf8').trim(), { typescript: 'strip' }).ok, true, '.nvmrc dentro da faixa');
  assert.match(fs.readFileSync('.npmrc', 'utf8'), /engine-strict=true/);
  for (const s of ['prestart', 'predefinir-senha', 'pretest']) assert.match(pkg.scripts[s], /verificar-node/);
  assert.match(fs.readFileSync('src/server.ts', 'utf8').split('\n')[0], /verificar-node\.mjs/, 'primeiro import do servidor');
});

// ───────────── #6 Login atrás de proxy e contador persistente ─────────────

test('Contador de login persiste entre reinícios (arquivo) e libera após a janela', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-'));
  const arquivo = path.join(dir, 'l.db');
  let db = abrirBanco(arquivo);
  definirSenha(db, 'senha-correta-12345');
  for (let i = 0; i < 5; i++) assert.deepEqual(entrar(db, 'errada', '1.2.3.4'), { erro: 'Senha incorreta.' });
  db.close();
  db = abrirBanco(arquivo); // "reinício"
  assert.match((entrar(db, 'senha-correta-12345', '1.2.3.4') as any).erro, /Muitas tentativas/, 'travado mesmo com a senha certa');
  assert.ok('token' in entrar(db, 'senha-correta-12345', '5.6.7.8'), 'outra origem não é afetada');
  db.prepare('UPDATE login_tentativa SET desde_ms = ?').run(Date.now() - 16 * 60_000);
  assert.ok('token' in entrar(db, 'senha-correta-12345', '1.2.3.4'), 'liberado após 15 min');
  assert.equal((db.prepare('SELECT COUNT(*) n FROM login_tentativa WHERE origem = ?').get('1.2.3.4') as any).n, 0, 'sucesso zera o contador');
  db.close();
});

test('origemDoCliente: ignora X-Forwarded-For por padrão; só confia se configurado, vindo de proxy listado, contando da direita', () => {
  const base = { confiarProxy: false, proxiesConfiaveis: ['127.0.0.1', '::1'], saltosProxy: 1 };
  const proxy = { ...base, confiarProxy: true };
  assert.equal(origemDoCliente('127.0.0.1', '9.9.9.9', base), '127.0.0.1', 'padrão: ignora o cabeçalho');
  assert.equal(origemDoCliente('127.0.0.1', '9.9.9.9', proxy), '9.9.9.9');
  assert.equal(origemDoCliente('127.0.0.1', '6.6.6.6, 9.9.9.9', proxy), '9.9.9.9', 'entrada forjada à esquerda é ignorada');
  assert.equal(origemDoCliente('127.0.0.1', ['6.6.6.6', '9.9.9.9'], proxy), '9.9.9.9');
  assert.equal(origemDoCliente('127.0.0.1', '9.9.9.9, 10.0.0.2', { ...proxy, saltosProxy: 2 }), '9.9.9.9');
  assert.equal(origemDoCliente('::ffff:127.0.0.1', '9.9.9.9', proxy), '9.9.9.9', 'IPv4 mapeado em IPv6');
  assert.equal(origemDoCliente('203.0.113.7', '9.9.9.9', proxy), '203.0.113.7', 'conexão que não é do proxy: cabeçalho forjado ignorado');
  assert.equal(origemDoCliente('127.0.0.1', undefined, proxy), '127.0.0.1');
  assert.equal(origemDoCliente('127.0.0.1', 'lixo', proxy), '127.0.0.1');
  assert.equal(origemDoCliente('127.0.0.1', '9.9.9.9', { ...proxy, saltosProxy: 3 }), '127.0.0.1', 'menos saltos que o esperado');
  assert.equal(origemDoCliente('127.0.0.1', '2001:db8::1', proxy), '2001:db8::1');
  const c = lerConfiguracao({ CONSELHO_CONFIAR_PROXY: 'sim', CONSELHO_PROXY_SALTOS: '2', CONSELHO_PROXIES_CONFIAVEIS: '10.0.0.1, 10.0.0.2' });
  assert.deepEqual([c.confiarProxy, c.saltosProxy, c.proxiesConfiaveis], [true, 2, ['10.0.0.1', '10.0.0.2']]);
  assert.equal(lerConfiguracao({}).confiarProxy, false);
});

async function servidorLogin(cfgExtra: Record<string, unknown>) {
  const db = abrirBanco(':memory:');
  semear(db);
  definirSenha(db, 'senha-correta-12345');
  const cfg = { ...lerConfiguracao({}), dirArquivos: '/tmp/conselho-teste-http3', ...cfgExtra } as any;
  const app = criarApp({ db, cfg, env: {}, fabrica: fabricaFalsa().fabrica });
  const srv = http.createServer((q, r) => { void app.tratar(q, r); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(srv.address() as any).port}`;
  const login = (senha: string, xff?: string) => fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conselho': '1', ...(xff ? { 'X-Forwarded-For': xff } : {}) }, body: JSON.stringify({ senha }),
  });
  return { login, fechar: () => srv.close() };
}

test('HTTP atrás de proxy configurado: cada cliente tem o seu contador; sem configuração todos dividem o IP do proxy', async () => {
  const comProxy = await servidorLogin({ confiarProxy: true });
  for (let i = 0; i < 5; i++) assert.equal((await comProxy.login('errada', '9.9.9.9')).status, 401);
  const bloqueado = await comProxy.login('senha-correta-12345', '9.9.9.9');
  assert.equal(bloqueado.status, 401);
  assert.match((await bloqueado.json()).erro, /Muitas tentativas/);
  assert.equal((await comProxy.login('senha-correta-12345', '8.8.8.8')).status, 200, 'outro cliente atrás do mesmo proxy não é bloqueado');
  comProxy.fechar();

  const semProxy = await servidorLogin({ confiarProxy: false });
  for (let i = 0; i < 5; i++) await semProxy.login('errada', `7.7.7.${i}`);
  assert.equal((await semProxy.login('senha-correta-12345', '8.8.8.8')).status, 401, 'cabeçalho ignorado: origem única (comportamento seguro)');
  semProxy.fechar();
});
