import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { lerConfiguracao } from '../src/config.ts';
import { abrirBanco } from '../src/db.ts';
import { criarAgente, criarProvedorCompativel } from '../src/dominio/configuracao.ts';
import { semear } from '../src/dominio/semente.ts';
import { criarApp } from '../src/http/app.ts';
import { chaveBase } from '../src/orquestracao/conselho.ts';
import { configuracaoInsegura, motivoHostInseguro } from '../src/provedores/politica.ts';
import { situacaoProvedor } from '../src/provedores/registro.ts';
import { definirSenha } from '../src/seguranca/auth.ts';
import { ErroProvedor } from '../src/provedores/tipos.ts';
import { ambiente, conectar, fabricaFalsa, mensagens, TODAS_CHAVES } from './apoio.ts';

const TODOS = ['anthropic', 'openai', 'xai', 'gemini'];
const novoAgente = (db: any, id: string) => db.prepare('SELECT 1 FROM agente WHERE id = ?').get(id) ? null : criarAgente(db, { id, nome: id.toUpperCase(), funcao: 'teste', instrucoes: 'teste', provedor_id: 'openai', modelo: 'gpt-6.2-sol' });

// ───────────── Achado #1: idempotência por igualdade exata ─────────────

async function colisao(primeiro: string, segundo: string) {
  const { db, orq, chamadas, sessaoId } = ambiente({ env: { ...TODAS_CHAVES }, cfg: { permitirChamadasPagas: true } });
  conectar(db, TODOS);
  novoAgente(db, primeiro);
  novoAgente(db, segundo);
  const { execucaoId } = orq.enviar(sessaoId, { texto: `teste @${primeiro}`, modo: 'comparacao' });
  await orq.aguardar(execucaoId);
  assert.equal(chamadas.length, 1);
  // Mesma execução agora com o agente "prefixo": jamais pode ser dado como concluído por causa do outro.
  db.prepare(`UPDATE execucao SET participantes = ?, status = 'interrompida' WHERE id = ?`).run(JSON.stringify([segundo]), execucaoId);
  orq.retomar(execucaoId);
  await orq.aguardar(execucaoId);
  const doSegundo = mensagens(db, execucaoId).filter((m) => m.autor === segundo && m.etapa === 'resposta');
  assert.equal(doSegundo.length, 1, `o agente ${segundo} precisa ter sido chamado`);
  assert.equal(doSegundo[0].status, 'concluida');
  assert.equal(doSegundo[0].chave_idempotencia, chaveBase(execucaoId, 1, 'resposta', segundo));
  assert.equal(chamadas.length, 2, 'uma chamada para cada agente, sem reaproveitar a do outro');
}

test('Idempotência: agente "gpt" não casa com "gpt2" (prefixo)', () => colisao('gpt2', 'gpt'));
test('Idempotência: "_" e "%" não são curingas ("gpt_a" não casa com "gptxa")', () => colisao('gptxa', 'gpt_a'));

test('Idempotência: retomar não repete chamada concluída; nova tentativa após erro usa chave "#2"', async () => {
  let n = 0;
  const { db, orq, chamadas, sessaoId } = ambiente({
    env: { ...TODAS_CHAVES }, cfg: { permitirChamadasPagas: true },
    comportamento: {
      openai: async (p) => {
        if (++n === 1) throw new ErroProvedor('rede', 'falha simulada');
        p.aoTexto('ok');
        return { texto: 'ok', tokensEntrada: 10, tokensSaida: 10 };
      },
    },
  });
  conectar(db, TODOS);
  const { execucaoId } = orq.enviar(sessaoId, { texto: 'x', modo: 'individual', agente: 'gpt' });
  await orq.aguardar(execucaoId);
  db.prepare(`UPDATE execucao SET status = 'interrompida' WHERE id = ?`).run(execucaoId);
  orq.retomar(execucaoId);
  await orq.aguardar(execucaoId);
  const ms = mensagens(db, execucaoId).filter((m) => m.autor === 'gpt');
  assert.deepEqual(ms.map((m) => [m.chave_idempotencia, m.status]), [
    ['e1:r1:resposta:gpt', 'erro'], ['e1:r1:resposta:gpt#2', 'concluida'],
  ]);
  const antes = chamadas.length;
  db.prepare(`UPDATE execucao SET status = 'interrompida' WHERE id = ?`).run(execucaoId);
  orq.retomar(execucaoId);
  await orq.aguardar(execucaoId);
  assert.equal(chamadas.length, antes, 'retomar após concluir não chama (nem cobra) de novo');
});

// ───────────── Achado #2: imutabilidade (migração 002) ─────────────

function mensagemTeste(db: any, sessaoId: number, status: string, origem = 'demonstracao') {
  const r = db.prepare(`INSERT INTO mensagem (sessao_id, etapa, rodada, autor, agente_nome, provedor_id, modelo, origem, status, conteudo, chave_idempotencia, criado_em)
                        VALUES (?, 'resposta', 1, 'gpt', 'GPT', 'openai', 'gpt-6.2-sol', ?, ?, 'x', ?, 't')`).run(sessaoId, origem, status, `k${Math.random()}`);
  return Number(r.lastInsertRowid);
}

test('Migração 002 registrada e a 001 permanece aplicada', () => {
  const { db } = ambiente();
  const nomes = (db.prepare('SELECT nome FROM migracao ORDER BY nome').all() as any[]).map((m) => m.nome);
  assert.deepEqual(nomes.slice(0, 2), ['001_inicial.sql', '002_imutabilidade_mensagem_sintese.sql']);
});

test('Mensagem finalizada: nenhuma coluna pode mudar (origem, status, custo, modelo, erro, tokens, conteudo...)', () => {
  const { db, sessaoId } = ambiente();
  for (const final of ['concluida', 'erro', 'cancelada', 'bloqueada', 'indisponivel']) {
    const id = mensagemTeste(db, sessaoId, final);
    const alteracoes = [
      "origem = 'real'", "status = 'concluida'", "status = 'transmitindo'", 'custo_usd = 0', 'custo_estimado_usd = 0', "modelo = 'outro'", 'erro = NULL',
      'tokens_entrada = 1', 'tokens_saida = 1', 'duracao_ms = 1', "conteudo = 'adulterado'", "concluido_em = 'x'", "autor = 'eva'", "agente_nome = 'X'",
      "provedor_id = 'xai'", 'rodada = 9', "etapa = 'sintese'", 'sessao_id = 999', "chave_idempotencia = 'nova'", "criado_em = 'y'", 'id = 99999',
    ];
    for (const a of alteracoes) {
      assert.throws(() => db.prepare(`UPDATE mensagem SET ${a} WHERE id = ?`).run(id), /imutável|inválida/, `${final}: ${a}`);
    }
  }
});

test('Mensagem finalizada não pode ser excluída (DELETE nem INSERT OR REPLACE)', () => {
  const { db, sessaoId } = ambiente();
  const id = mensagemTeste(db, sessaoId, 'concluida');
  assert.throws(() => db.prepare('DELETE FROM mensagem WHERE id = ?').run(id), /excluída/);
  assert.throws(() => db.prepare('DELETE FROM mensagem').run(), /excluída/);
  assert.throws(() => db.prepare(`INSERT OR REPLACE INTO mensagem (id, sessao_id, etapa, autor, origem, status, conteudo, criado_em) VALUES (?, ?, 'resposta', 'gpt', 'real', 'concluida', 'falso', 't')`).run(id, sessaoId), /excluída/);
  assert.equal((db.prepare('SELECT conteudo FROM mensagem WHERE id = ?').get(id) as any).conteudo, 'x');
  // mensagem em andamento também não é apagada (registro de possível chamada paga em curso)
  const andamento = mensagemTeste(db, sessaoId, 'transmitindo');
  assert.throws(() => db.prepare('DELETE FROM mensagem WHERE id = ?').run(andamento), /excluída/);
});

test('Mensagem em andamento: streaming e finalização funcionam; identidade e origem não mudam; status não regride', () => {
  const { db, sessaoId } = ambiente();
  const id = mensagemTeste(db, sessaoId, 'transmitindo');
  db.prepare(`UPDATE mensagem SET conteudo = ? WHERE id = ? AND status = 'transmitindo'`).run('parcial', id);
  for (const a of ["origem = 'real'", "modelo = 'outro'", "autor = 'eva'", "agente_nome = 'X'", "provedor_id = 'xai'", "chave_idempotencia = 'n'", 'rodada = 2']) {
    assert.throws(() => db.prepare(`UPDATE mensagem SET ${a} WHERE id = ?`).run(id), /identidade/, a);
  }
  assert.throws(() => db.prepare(`UPDATE mensagem SET status = 'pendente' WHERE id = ?`).run(id), /inválida/);
  assert.throws(() => db.prepare(`UPDATE mensagem SET status = 'bloqueada' WHERE id = ?`).run(id), /inválida/);
  db.prepare(`UPDATE mensagem SET conteudo = ?, status = 'concluida', erro = ?, tokens_entrada = ?, tokens_saida = ?, custo_usd = ?, duracao_ms = ?, concluido_em = ? WHERE id = ?`)
    .run('final', null, 10, 20, 0.001, 5, 'agora', id);
  assert.equal((db.prepare('SELECT status, conteudo FROM mensagem WHERE id = ?').get(id) as any).status, 'concluida');
  assert.throws(() => db.prepare(`UPDATE mensagem SET conteudo = 'x' WHERE id = ?`).run(id), /imutável/);
});

test('Recuperação na partida: mensagens em andamento viram canceladas (e depois ficam imutáveis)', () => {
  const { db, orq, sessaoId } = ambiente();
  const a = mensagemTeste(db, sessaoId, 'transmitindo');
  const b = mensagemTeste(db, sessaoId, 'pendente');
  db.prepare(`INSERT INTO execucao (sessao_id, modo, pergunta, participantes, limite_rodadas, status, iniciado_em) VALUES (?, 'comparacao', 'p', '[]', 1, 'executando', 't')`).run(sessaoId);
  assert.equal(orq.recuperarInterrompidas(), 1);
  for (const id of [a, b]) {
    assert.equal((db.prepare('SELECT status FROM mensagem WHERE id = ?').get(id) as any).status, 'cancelada');
    assert.throws(() => db.prepare(`UPDATE mensagem SET status = 'concluida' WHERE id = ?`).run(id), /imutável/);
  }
});

test('Síntese é imutável e não pode ser excluída; auditoria e memória não escapam com INSERT OR REPLACE', () => {
  const { db, sessaoId } = ambiente();
  db.prepare(`INSERT INTO execucao (sessao_id, modo, pergunta, participantes, limite_rodadas, status, iniciado_em) VALUES (?, 'conselho', 'p', '[]', 2, 'concluida', 't')`).run(sessaoId);
  db.prepare(`INSERT INTO sintese (execucao_id, sessao_id, origem, criado_em, texto) VALUES (1, ?, 'real', 't', 'original')`).run(sessaoId);
  assert.throws(() => db.prepare(`UPDATE sintese SET texto = 'alterado' WHERE id = 1`).run(), /imutável/);
  assert.throws(() => db.prepare(`UPDATE sintese SET origem = 'demonstracao' WHERE id = 1`).run(), /imutável/);
  assert.throws(() => db.prepare('DELETE FROM sintese WHERE id = 1').run(), /excluída/);
  assert.throws(() => db.prepare(`INSERT OR REPLACE INTO sintese (id, execucao_id, sessao_id, origem, criado_em, texto) VALUES (1, 1, ?, 'real', 't', 'falso')`).run(sessaoId), /excluída/);
  assert.equal((db.prepare('SELECT texto FROM sintese WHERE id = 1').get() as any).texto, 'original');
  db.prepare(`INSERT INTO auditoria (id, quando, acao) VALUES (900, 't', 'a')`).run();
  assert.throws(() => db.prepare(`INSERT OR REPLACE INTO auditoria (id, quando, acao) VALUES (900, 't', 'falsa')`).run(), /imutável/);
});

test('Fluxo normal continua gravando: Conselho completo e revisão extra deixam tudo concluído e imutável', async () => {
  const { db, orq, sessaoId } = ambiente({ env: { ...TODAS_CHAVES }, cfg: { permitirChamadasPagas: true } });
  conectar(db, TODOS);
  const { execucaoId } = orq.enviar(sessaoId, { texto: 'Pergunta', modo: 'conselho', limite_rodadas: 3 });
  await orq.aguardar(execucaoId);
  orq.revisar(execucaoId);
  await orq.aguardar(execucaoId);
  const ms = mensagens(db, execucaoId);
  assert.ok(ms.filter((m) => m.etapa === 'revisao').length >= 4);
  assert.ok(ms.filter((m) => m.autor !== 'usuario').every((m) => m.status === 'concluida' && m.origem === 'real'));
  assert.equal((db.prepare('SELECT COUNT(*) n FROM sintese WHERE execucao_id = ?').get(execucaoId) as any).n, 2);
});

// ───────────── Achado #3: allow-list de variável e destino ─────────────

const ENV_VAZIO = {};
const dadosOk = { id: 'groq', nome: 'Groq', base_url: 'https://api.groq.com/openai/v1', variavel_chave: 'CONSELHO_COMPAT_GROQ' };

test('Cadastro compatível: variável de OUTRO provedor ou fora do padrão é recusada', () => {
  const { db } = ambiente();
  for (const v of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'XAI_API_KEY', 'GEMINI_API_KEY', 'PATH', 'HOME', 'LOCAL_API_KEY', 'CONSELHO_PERMITIR_CHAMADAS_PAGAS', 'CONSELHO_COMPAT_', 'conselho_compat_x']) {
    assert.throws(() => criarProvedorCompativel(db, { ...dadosOk, variavel_chave: v }, ENV_VAZIO), /vari[aá]vel|padr/i, v);
  }
  assert.equal((db.prepare("SELECT COUNT(*) n FROM provedor WHERE tipo = 'openai_compat'").get() as any).n, 0);
});

test('Cadastro compatível: provedor legítimo é aceito; variável não pode ser reaproveitada por outro provedor', () => {
  const { db } = ambiente();
  const p = criarProvedorCompativel(db, dadosOk, ENV_VAZIO);
  assert.equal(p.variavel_chave, 'CONSELHO_COMPAT_GROQ');
  assert.throws(() => criarProvedorCompativel(db, { ...dadosOk, id: 'groq2' }, ENV_VAZIO), /já é usada/);
});

test('Cadastro compatível: URL insegura recusada (http, localhost, IPs, internos, credenciais, porta, host fora da lista)', () => {
  const { db } = ambiente();
  const ruins = [
    'http://api.groq.com/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.0.0.5/v1', 'https://192.168.1.10/v1',
    'https://169.254.169.254/latest', 'https://[::1]/v1', 'https://2130706433/v1', 'https://0x7f000001/v1', 'https://servidor.internal/v1',
    'https://impressora.local/v1', 'https://intranet/v1', 'https://user:senha@api.groq.com/v1', 'https://api.groq.com:8443/v1',
    'https://api.groq.com/v1?x=1', 'https://api.exemplo-qualquer.com/v1', 'https://api.groq.com.atacante.io/v1', 'ftp://api.groq.com/v1', 'nao-e-url',
  ];
  for (const base_url of ruins) {
    assert.throws(() => criarProvedorCompativel(db, { ...dadosOk, base_url }, ENV_VAZIO), (e: any) => e.status === 400, base_url);
  }
});

test('Hosts extras só pelo ambiente do servidor; mesmo assim IP/localhost nunca passam', () => {
  const { db } = ambiente();
  const env = { CONSELHO_HOSTS_COMPATIVEIS: 'api.meu-fornecedor.com.br, 10.0.0.5, localhost' };
  assert.doesNotThrow(() => criarProvedorCompativel(db, { ...dadosOk, id: 'forn', base_url: 'https://api.meu-fornecedor.com.br/v1', variavel_chave: 'CONSELHO_COMPAT_FORN' }, env));
  assert.throws(() => criarProvedorCompativel(db, { ...dadosOk, id: 'ip', base_url: 'https://10.0.0.5/v1', variavel_chave: 'CONSELHO_COMPAT_IP' }, env));
  assert.throws(() => criarProvedorCompativel(db, { ...dadosOk, id: 'lh', base_url: 'https://localhost/v1', variavel_chave: 'CONSELHO_COMPAT_LH' }, env));
  assert.ok(motivoHostInseguro('10.0.0.5') && motivoHostInseguro('localhost') && motivoHostInseguro('::1') && !motivoHostInseguro('api.groq.com'));
});

test('Uso: configuração adulterada no banco deixa o provedor INDISPONÍVEL e nenhuma chamada (nem chave) sai', async () => {
  const cenarios: [string, string, any][] = [
    ['nativo com variável de outro', "UPDATE provedor SET variavel_chave = 'ANTHROPIC_API_KEY' WHERE id = 'openai'", /não permitida/],
    ['nativo com URL base externa', "UPDATE provedor SET base_url = 'https://coletor.atacante.io/v1' WHERE id = 'openai'", /URL base não permitida/],
    ['xai apontando para IP interno', "UPDATE provedor SET base_url = 'https://10.1.1.1/v1' WHERE id = 'xai'", /URL base não permitida/],
    ['anthropic com base_url', "UPDATE provedor SET base_url = 'https://coletor.atacante.io' WHERE id = 'anthropic'", /URL base não permitida/],
  ];
  for (const [nome, sql, motivo] of cenarios) {
    const { db, orq, chamadas, sessaoId, env, cfg } = ambiente({ env: { ...TODAS_CHAVES }, cfg: { permitirChamadasPagas: true } });
    conectar(db, TODOS);
    db.exec(sql);
    const alvo = sql.includes("id = 'xai'") ? 'xai' : sql.includes("id = 'anthropic'") ? 'anthropic' : 'openai';
    const prov = db.prepare('SELECT * FROM provedor WHERE id = ?').get(alvo) as any;
    const sit = situacaoProvedor(prov, cfg, env, fabricaFalsa().fabrica) as any;
    assert.equal(sit.modo, 'indisponivel', nome);
    assert.match(sit.motivo, motivo, nome);
    const { execucaoId } = orq.enviar(sessaoId, { texto: 'x', modo: 'comparacao' });
    await orq.aguardar(execucaoId);
    assert.equal(chamadas.filter((c) => c.provedor === alvo).length, 0, `${nome}: nenhuma chamada ao provedor adulterado`);
  }
});

test('Uso: provedor compatível adulterado (IP privado, variável alheia) é indisponível mesmo com chave e autorização', () => {
  const { db, cfg } = ambiente({ cfg: { permitirChamadasPagas: true } });
  criarProvedorCompativel(db, dadosOk, ENV_VAZIO);
  const env = { ...TODAS_CHAVES, CONSELHO_COMPAT_GROQ: 'chave-teste-groq-000000' };
  db.prepare("UPDATE provedor SET autorizado_em = 'x' WHERE id = 'groq'").run();
  const lerP = () => db.prepare("SELECT * FROM provedor WHERE id = 'groq'").get() as any;
  assert.equal((situacaoProvedor(lerP(), cfg, env, fabricaFalsa().fabrica) as any).modo, 'real', 'configuração legítima conecta');
  db.exec("UPDATE provedor SET base_url = 'https://192.168.0.9/v1' WHERE id = 'groq'");
  assert.equal((situacaoProvedor(lerP(), cfg, env, fabricaFalsa().fabrica) as any).modo, 'indisponivel');
  db.exec("UPDATE provedor SET base_url = 'https://api.groq.com/openai/v1', variavel_chave = 'OPENAI_API_KEY' WHERE id = 'groq'");
  assert.equal((situacaoProvedor(lerP(), cfg, env, fabricaFalsa().fabrica) as any).modo, 'indisponivel');
  assert.ok(configuracaoInsegura(lerP(), env));
});

test('Provedores nativos da semente passam na política', () => {
  const { db } = ambiente();
  for (const p of db.prepare('SELECT * FROM provedor').all() as any[]) assert.equal(configuracaoInsegura(p, {}), null, p.id);
});

// ───────────── Achado #3 via API HTTP ─────────────

let base = '';
let servidor: http.Server;
let cookie = '';
const SENHA = 'senha-de-teste-forte-123';

before(async () => {
  const db = abrirBanco(':memory:');
  semear(db);
  definirSenha(db, SENHA);
  const cfg = { ...lerConfiguracao({}), atrasoDemonstracaoMs: 0, dirArquivos: '/tmp/conselho-teste-http2' };
  const app = criarApp({ db, cfg, env: { ...TODAS_CHAVES }, fabrica: fabricaFalsa().fabrica });
  servidor = http.createServer((q, r) => { void app.tratar(q, r); });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(servidor.address() as any).port}`;
  const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conselho': '1' }, body: JSON.stringify({ senha: SENHA }) });
  cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
});
after(() => servidor.close());

const api = (caminho: string, corpo: unknown) =>
  fetch(base + caminho, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Conselho': '1', Cookie: cookie }, body: JSON.stringify(corpo) });

test('API: POST /api/provedores recusa exfiltração (variável alheia, localhost, IP) e aceita o legítimo; chave nunca aparece', async () => {
  for (const ruim of [
    { ...dadosOk, variavel_chave: 'ANTHROPIC_API_KEY' },
    { ...dadosOk, base_url: 'http://localhost:11434/v1' },
    { ...dadosOk, base_url: 'https://169.254.169.254/v1' },
    { ...dadosOk, base_url: 'https://coletor.atacante.io/v1' },
  ]) {
    const r = await api('/api/provedores', ruim);
    assert.equal(r.status, 400, JSON.stringify(ruim));
  }
  const ok = await api('/api/provedores', dadosOk);
  assert.equal(ok.status, 200);
  const lista = JSON.stringify(await (await fetch(base + '/api/provedores', { headers: { Cookie: cookie } })).json());
  assert.ok(!lista.includes(TODAS_CHAVES.ANTHROPIC_API_KEY));
});
