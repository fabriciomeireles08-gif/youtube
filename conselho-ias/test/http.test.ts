import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { lerConfiguracao } from '../src/config.ts';
import { abrirBanco } from '../src/db.ts';
import { semear } from '../src/dominio/semente.ts';
import { criarApp } from '../src/http/app.ts';
import { definirSenha } from '../src/seguranca/auth.ts';
import { redigir } from '../src/seguranca/redacao.ts';
import { fabricaFalsa, TODAS_CHAVES } from './apoio.ts';

let base = '';
let servidor: http.Server;
let cookie = '';
const SENHA = 'senha-de-teste-forte-123';

before(async () => {
  const db = abrirBanco(':memory:');
  semear(db);
  definirSenha(db, SENHA);
  const cfg = { ...lerConfiguracao({}), atrasoDemonstracaoMs: 0, dirArquivos: '/tmp/conselho-teste-http' };
  const app = criarApp({ db, cfg, env: { ...TODAS_CHAVES }, fabrica: fabricaFalsa().fabrica });
  servidor = http.createServer((q, r) => { void app.tratar(q, r); });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(servidor.address() as any).port}`;
});
after(() => servidor.close());

const api = (caminho: string, opcoes: RequestInit & { csrf?: boolean } = {}) =>
  fetch(base + caminho, { ...opcoes, headers: { 'Content-Type': 'application/json', ...(opcoes.csrf === false ? {} : { 'X-Conselho': '1' }), ...(cookie ? { Cookie: cookie } : {}), ...(opcoes.headers as any) } });

test('API exige autenticação; senha errada é recusada; login cria cookie HttpOnly/SameSite', async () => {
  assert.equal((await api('/api/projetos')).status, 401);
  assert.equal((await api('/api/login', { method: 'POST', body: JSON.stringify({ senha: 'errada' }) })).status, 401);
  const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ senha: SENHA }) });
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie')!;
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
  const projetos = await (await api('/api/projetos')).json();
  assert.deepEqual(projetos.map((p: any) => p.nome), ['Inventário', 'Logística', 'Almoxarifado', 'Desenvolvimento', 'Pessoal']);
});

test('Proteção CSRF: mutação sem cabeçalho próprio ou de outra origem é recusada', async () => {
  assert.equal((await api('/api/projetos', { method: 'POST', body: JSON.stringify({ nome: 'X' }), csrf: false })).status, 403);
  assert.equal((await api('/api/projetos', { method: 'POST', body: JSON.stringify({ nome: 'X' }), headers: { Origin: 'https://malicioso.example' } })).status, 403);
  assert.equal((await api('/api/projetos', { method: 'POST', body: JSON.stringify({ nome: 'Compras' }) })).status, 200);
});

test('Chaves nunca saem do servidor; cabeçalhos de segurança presentes; sem path traversal', async () => {
  const r = await api('/api/estado');
  const corpo = await r.text();
  for (const chave of Object.values(TODAS_CHAVES)) assert.ok(!corpo.includes(chave), 'chave vazou na API');
  assert.match(r.headers.get('content-security-policy')!, /script-src 'self'/);
  const est = JSON.parse(corpo);
  assert.ok(est.provedores.every((p: any) => p.chave_configurada === true && p.situacao === 'demonstracao'));
  const t = await fetch(base + '/..%2f..%2fpackage.json');
  assert.equal(t.status, 404);
  assert.equal(redigir('erro com sk-ant-abcdefghijklmnop e xai-abcdefghijklmnopqrst'), 'erro com [REDIGIDO] e [REDIGIDO]');
});

test('Autorizar provedor exige confirmação explícita e fica na auditoria', async () => {
  const sem = await api('/api/provedores/openai', { method: 'PUT', body: JSON.stringify({ autorizar: true }) });
  assert.equal(sem.status, 400);
  const com = await api('/api/provedores/openai', { method: 'PUT', body: JSON.stringify({ autorizar: true, confirmacao: 'AUTORIZO' }) });
  assert.equal(com.status, 200);
  const aud = await (await api('/api/auditoria')).json();
  assert.ok(aud.some((a: any) => a.acao === 'provedor.alterado' && a.alvo === 'provedor:openai'));
  await api('/api/provedores/openai', { method: 'PUT', body: JSON.stringify({ autorizar: false }) });
});

test('Fluxo ponta a ponta: pergunta ao Conselho com eventos em streaming (SSE) e registro persistente', async () => {
  const sessao = await (await api('/api/salas/1/sessoes', { method: 'POST', body: JSON.stringify({ titulo: 'Acuracidade' }) })).json();
  const { execucaoId } = await (await api(`/api/sessoes/${sessao.id}/perguntas`, { method: 'POST', body: JSON.stringify({ texto: 'Meta de acuracidade?', modo: 'conselho' }) })).json();
  const r = await api(`/api/execucoes/${execucaoId}/eventos`);
  const texto = await r.text();
  const eventos = texto.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  const tipos = new Set(eventos.map((e) => e.tipo));
  assert.ok(tipos.has('fim'));
  const det = await (await api(`/api/sessoes/${sessao.id}`)).json();
  assert.equal(det.sinteses.length, 1);
  assert.ok(det.mensagens.length >= 10);
});
