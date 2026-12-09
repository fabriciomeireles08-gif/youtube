import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Configuracao } from '../config.ts';
import type { Banco } from '../db.ts';
import { buscarSimilar, buscarTexto } from '../dominio/busca.ts';
import * as conf from '../dominio/configuracao.ts';
import * as dec from '../dominio/decisoes.ts';
import * as docs from '../dominio/documentos.ts';
import { ErroNegocio } from '../dominio/erros.ts';
import * as mem from '../dominio/memoria.ts';
import * as ws from '../dominio/workspace.ts';
import { Orquestrador } from '../orquestracao/conselho.ts';
import type { FabricaAdaptador } from '../provedores/registro.ts';
import { COOKIE, entrar, sair, senhaDefinida, validarSessao } from '../seguranca/auth.ts';
import { origemDoCliente } from '../seguranca/origem.ts';
import { erroSeguro } from '../seguranca/redacao.ts';
import { INTEGRACOES } from './integracoes.ts';

const DIR_PUBLICO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

const CABECALHOS_SEGURANCA = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

type Ctx = { req: IncomingMessage; res: ServerResponse; params: string[]; corpo: any; url: URL };
type Handler = (c: Ctx) => unknown | Promise<unknown>;

export interface OpcoesApp { db: Banco; cfg: Configuracao; env: NodeJS.ProcessEnv; fabrica: FabricaAdaptador }

function lerCookie(req: IncomingMessage, nome: string): string | undefined {
  const c = req.headers.cookie ?? '';
  for (const parte of c.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

function enviarJson(res: ServerResponse, status: number, dados: unknown) {
  res.writeHead(status, { ...CABECALHOS_SEGURANCA, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(dados));
}

async function lerCorpo(req: IncomingMessage, limite: number): Promise<any> {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  const partes: Buffer[] = [];
  let total = 0;
  for await (const p of req) {
    total += (p as Buffer).length;
    if (total > limite) throw new ErroNegocio(413, 'Requisição grande demais.');
    partes.push(p as Buffer);
  }
  if (!total) return {};
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw new ErroNegocio(400, 'JSON inválido.');
  }
}

export function criarApp(o: OpcoesApp) {
  const { db, cfg, env, fabrica } = o;
  const orq = new Orquestrador(db, cfg, env, fabrica);
  const rotas: [string, RegExp, Handler][] = [];
  const rota = (m: string, p: string, h: Handler) => rotas.push([m, new RegExp(`^${p.replace(/:id/g, '(\\d+)').replace(/:slug/g, '([a-z][a-z0-9_]*)')}$`), h]);
  const n = (s: string) => Number(s);

  // --- estado geral ---
  rota('GET', '/api/estado', () => ({
    modoDemonstracao: cfg.modoDemonstracao,
    chamadasPagasPermitidas: cfg.permitirChamadasPagas,
    limitesPadrao: { sessao_usd: cfg.limiteSessaoUsd, projeto_mensal_usd: cfg.limiteProjetoMensalUsd, provedor_mensal_usd: cfg.limiteProvedorMensalUsd },
    politicaInjecao: cfg.politicaInjecao,
    agentes: conf.listarAgentes(db),
    provedores: conf.listarProvedores(db, cfg, env),
  }));

  // --- projetos, salas, sessões ---
  rota('GET', '/api/projetos', () => ws.listarProjetos(db));
  rota('POST', '/api/projetos', (c) => ws.criarProjeto(db, c.corpo));
  rota('PATCH', '/api/projetos/:id', (c) => ws.atualizarProjeto(db, n(c.params[0]), c.corpo));
  rota('GET', '/api/projetos/:id/salas', (c) => ws.listarSalas(db, n(c.params[0])));
  rota('POST', '/api/projetos/:id/salas', (c) => ws.criarSala(db, n(c.params[0]), c.corpo));
  rota('GET', '/api/salas/:id/sessoes', (c) => ws.listarSessoes(db, n(c.params[0])));
  rota('POST', '/api/salas/:id/sessoes', (c) => ws.criarSessao(db, n(c.params[0]), c.corpo));
  rota('GET', '/api/sessoes/:id', (c) => ({ ...ws.detalheSessao(db, n(c.params[0])), emAndamento: execucoesAtivas(n(c.params[0])) }));
  rota('PATCH', '/api/sessoes/:id', (c) => ws.atualizarSessao(db, n(c.params[0]), c.corpo));

  const execucoesAtivas = (sessaoId: number) =>
    (db.prepare(`SELECT id FROM execucao WHERE sessao_id = ? AND status = 'executando'`).all(sessaoId) as { id: number }[])
      .map((e) => e.id).filter((id) => orq.emAndamento(id));

  // --- conversa / orquestração ---
  rota('POST', '/api/sessoes/:id/perguntas', (c) => orq.enviar(n(c.params[0]), c.corpo));
  rota('POST', '/api/execucoes/:id/cancelar', (c) => ({ cancelada: orq.cancelar(n(c.params[0])) }));
  rota('POST', '/api/execucoes/:id/retomar', (c) => { orq.retomar(n(c.params[0])); return { ok: true }; });
  rota('POST', '/api/execucoes/:id/revisar', (c) => { orq.revisar(n(c.params[0])); return { ok: true }; });
  rota('GET', '/api/execucoes/:id/eventos', (c) => {
    const id = n(c.params[0]);
    c.res.writeHead(200, { ...CABECALHOS_SEGURANCA, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const enviar = (e: unknown) => c.res.write(`data: ${JSON.stringify(e)}\n\n`);
    const cancelar = orq.assinar(id, (e) => { enviar(e); if (e.tipo === 'fim') c.res.end(); });
    if (!cancelar) { enviar({ tipo: 'fim', status: 'inativa' }); c.res.end(); return SEM_RESPOSTA; }
    const ping = setInterval(() => c.res.write(': ping\n\n'), 15_000);
    c.req.on('close', () => { clearInterval(ping); cancelar(); });
    return SEM_RESPOSTA;
  });

  // --- agentes e provedores ---
  rota('GET', '/api/agentes', () => conf.listarAgentes(db));
  rota('POST', '/api/agentes', (c) => conf.criarAgente(db, c.corpo));
  rota('PUT', '/api/agentes/:slug', (c) => conf.atualizarAgente(db, c.params[0], c.corpo));
  rota('GET', '/api/provedores', () => conf.listarProvedores(db, cfg, env));
  rota('POST', '/api/provedores', (c) => conf.criarProvedorCompativel(db, c.corpo, env));
  rota('PUT', '/api/provedores/:slug', (c) => conf.atualizarProvedor(db, c.params[0], c.corpo));
  rota('PUT', '/api/provedores/:slug/precos', (c) => { conf.definirPreco(db, c.params[0], c.corpo); return { ok: true }; });
  rota('GET', '/api/integracoes', () => INTEGRACOES);

  // --- memória ---
  rota('GET', '/api/projetos/:id/memorias', (c) => mem.listarMemorias(db, n(c.params[0]), c.url.searchParams.get('excluidas') === '1'));
  rota('POST', '/api/projetos/:id/memorias', (c) => mem.criarMemoria(db, n(c.params[0]), c.corpo));
  rota('PUT', '/api/memorias/:id', (c) => mem.corrigirMemoria(db, n(c.params[0]), c.corpo));
  rota('DELETE', '/api/memorias/:id', (c) => mem.excluirMemoria(db, n(c.params[0]), c.url.searchParams.get('motivo') || 'exclusão'));
  rota('POST', '/api/memorias/:id/restaurar', (c) => mem.restaurarMemoria(db, n(c.params[0])));
  rota('GET', '/api/memorias/:id/versoes', (c) => mem.versoesMemoria(db, n(c.params[0])));

  // --- documentos ---
  rota('GET', '/api/projetos/:id/documentos', (c) => docs.listarDocumentos(db, n(c.params[0]), cfg.politicaInjecao));
  rota('POST', '/api/projetos/:id/documentos', (c) => docs.enviarDocumento(db, cfg.dirArquivos, n(c.params[0]), c.corpo, cfg.limiteUploadBytes, { politicaInjecao: cfg.politicaInjecao, limitesExtracao: cfg.limitesExtracao }));
  rota('DELETE', '/api/documentos/:id', (c) => { docs.excluirDocumento(db, n(c.params[0])); return { ok: true }; });
  rota('GET', '/api/documentos/:id/texto', (c) => docs.textoDocumento(db, n(c.params[0])));
  rota('GET', '/api/documentos/:id/arquivo', (c) => {
    const a = docs.arquivoDocumento(db, cfg.dirArquivos, n(c.params[0]));
    c.res.writeHead(200, {
      ...CABECALHOS_SEGURANCA, 'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.nome)}`, 'Cache-Control': 'no-store',
    });
    fs.createReadStream(a.caminho).pipe(c.res);
    return SEM_RESPOSTA;
  });

  // --- busca, compartilhamento, decisões, exportação, auditoria ---
  rota('GET', '/api/projetos/:id/busca', (c) => {
    const id = n(c.params[0]);
    ws.obterProjeto(db, id);
    const q = c.url.searchParams.get('q') ?? '';
    return c.url.searchParams.get('metodo') === 'similaridade' ? buscarSimilar(db, id, q) : buscarTexto(db, id, q);
  });
  rota('GET', '/api/projetos/:id/compartilhamento', (c) => conf.listarCompartilhamento(db, n(c.params[0])));
  rota('PUT', '/api/projetos/:id/compartilhamento', (c) => conf.definirCompartilhamento(db, n(c.params[0]), c.corpo?.lista));
  rota('POST', '/api/sinteses/:id/decisao', (c) => dec.salvarDecisao(db, n(c.params[0]), c.corpo));
  rota('GET', '/api/projetos/:id/decisoes', (c) => dec.listarDecisoes(db, n(c.params[0])));
  rota('PATCH', '/api/tarefas/:id', (c) => dec.atualizarTarefa(db, n(c.params[0]), c.corpo));
  rota('GET', '/api/projetos/:id/exportar', (c) => {
    const dados = dec.exportarProjeto(db, n(c.params[0]));
    c.res.writeHead(200, {
      ...CABECALHOS_SEGURANCA, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="conselho-projeto-${c.params[0]}.json"`,
    });
    c.res.end(JSON.stringify(dados, null, 2));
    return SEM_RESPOSTA;
  });
  rota('GET', '/api/auditoria', () => db.prepare('SELECT * FROM auditoria ORDER BY id DESC LIMIT 300').all());

  const recuperadas = orq.recuperarInterrompidas();

  async function tratar(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://local');
    try {
      // Autenticação
      if (url.pathname === '/api/login' && req.method === 'POST') {
        validarOrigem(req);
        const corpo = await lerCorpo(req, 10_000);
        const r = entrar(db, corpo.senha, origemDoCliente(req.socket.remoteAddress, req.headers['x-forwarded-for'], cfg));
        if ('erro' in r) return enviarJson(res, 401, { erro: r.erro });
        res.setHeader('Set-Cookie', `${COOKIE}=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${cfg.cookieSeguro ? '; Secure' : ''}`);
        return enviarJson(res, 200, { ok: true });
      }
      if (url.pathname === '/api/sessao-usuario') {
        return enviarJson(res, 200, { autenticado: validarSessao(db, lerCookie(req, COOKIE)), senhaDefinida: senhaDefinida(db) });
      }
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        validarOrigem(req);
        sair(db, lerCookie(req, COOKIE));
        res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
        return enviarJson(res, 200, { ok: true });
      }
      if (url.pathname.startsWith('/api/')) {
        if (!validarSessao(db, lerCookie(req, COOKIE))) return enviarJson(res, 401, { erro: 'Sessão expirada. Entre novamente.' });
        if (req.method !== 'GET') validarOrigem(req);
        const limite = /\/documentos$/.test(url.pathname) ? cfg.limiteUploadBytes * 1.4 + 10_000 : 1_000_000;
        for (const [m, re, h] of rotas) {
          if (m !== req.method) continue;
          const achou = url.pathname.match(re);
          if (!achou) continue;
          const corpo = await lerCorpo(req, limite);
          const r = await h({ req, res, params: achou.slice(1), corpo, url });
          if (r !== SEM_RESPOSTA) enviarJson(res, 200, r ?? { ok: true });
          return;
        }
        return enviarJson(res, 404, { erro: 'Rota não encontrada.' });
      }
      return servirEstatico(url.pathname, res);
    } catch (e) {
      if (e instanceof ErroNegocio) return enviarJson(res, e.status, { erro: e.message });
      const msg = erroSeguro(e);
      if (/UNIQUE constraint/.test(msg)) return enviarJson(res, 409, { erro: 'Registro duplicado.' });
      console.error('[erro]', req.method, url.pathname, msg);
      if (!res.headersSent) enviarJson(res, 500, { erro: 'Erro interno. Consulte o log do servidor.' });
    }
  }

  return { tratar, orquestrador: orq, recuperadas };
}

const SEM_RESPOSTA = Symbol('sem-resposta');

/** Proteção CSRF: mutações exigem cabeçalho próprio (não enviável por outro site sem CORS) e origem compatível. */
function validarOrigem(req: IncomingMessage) {
  if (req.headers['x-conselho'] !== '1') throw new ErroNegocio(403, 'Requisição sem o cabeçalho de segurança.');
  const origem = req.headers.origin;
  if (origem && new URL(origem).host !== req.headers.host) throw new ErroNegocio(403, 'Origem não permitida.');
}

function servirEstatico(caminho: string, res: ServerResponse) {
  const rel = caminho === '/' ? 'index.html' : caminho.replace(/^\/+/, '');
  const alvo = path.resolve(DIR_PUBLICO, rel);
  if (!alvo.startsWith(DIR_PUBLICO + path.sep) || !fs.existsSync(alvo) || !fs.statSync(alvo).isFile()) {
    res.writeHead(404, { ...CABECALHOS_SEGURANCA, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Não encontrado');
  }
  res.writeHead(200, { ...CABECALHOS_SEGURANCA, 'Content-Type': MIME[path.extname(alvo)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(alvo).pipe(res);
}
