import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITES_EXTRACAO_PADRAO, type LimitesExtracao, type PoliticaInjecao } from '../config.ts';
import { agora, json, transacao, type Banco } from '../db.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { detectarInjecao } from '../seguranca/injecao.ts';
import { removerIndice } from './busca.ts';
import { invalido, naoEncontrado, texto } from './erros.ts';
import { extrairBinario, limitarTexto } from './extracao.ts';
import { apagarTrechos, gravarTrechos } from './trechos.ts';
import { obterProjeto } from './workspace.ts';

export interface OpcoesDocumento {
  politicaInjecao?: PoliticaInjecao;
  limitesExtracao?: LimitesExtracao;
}

const TIPOS: Record<string, { mime: string; classe: 'texto' | 'html' | 'pdf' | 'planilha' | 'imagem' }> = {
  txt: { mime: 'text/plain', classe: 'texto' },
  md: { mime: 'text/markdown', classe: 'texto' },
  csv: { mime: 'text/csv', classe: 'texto' },
  json: { mime: 'application/json', classe: 'texto' },
  html: { mime: 'text/html', classe: 'html' },
  htm: { mime: 'text/html', classe: 'html' },
  pdf: { mime: 'application/pdf', classe: 'pdf' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', classe: 'planilha' },
  xls: { mime: 'application/vnd.ms-excel', classe: 'planilha' },
  png: { mime: 'image/png', classe: 'imagem' },
  jpg: { mime: 'image/jpeg', classe: 'imagem' },
  jpeg: { mime: 'image/jpeg', classe: 'imagem' },
  webp: { mime: 'image/webp', classe: 'imagem' },
  gif: { mime: 'image/gif', classe: 'imagem' },
};

export function htmlParaTexto(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function conferirAssinatura(classe: string, ext: string, buf: Buffer) {
  const ini = buf.subarray(0, 8);
  const ok =
    classe === 'pdf' ? ini.toString('latin1').startsWith('%PDF') :
    ext === 'xlsx' ? ini[0] === 0x50 && ini[1] === 0x4b :
    ext === 'png' ? ini[0] === 0x89 && ini.toString('latin1', 1, 4) === 'PNG' :
    ext === 'jpg' || ext === 'jpeg' ? ini[0] === 0xff && ini[1] === 0xd8 :
    ext === 'gif' ? ini.toString('latin1').startsWith('GIF8') :
    ext === 'webp' ? buf.toString('latin1', 8, 12) === 'WEBP' : true;
  if (!ok) throw invalido('O conteúdo do arquivo não corresponde à extensão informada.');
}

export async function enviarDocumento(db: Banco, dirArquivos: string, projetoId: number, d: { nome?: unknown; conteudoBase64?: unknown }, limiteBytes: number, opcoes: OpcoesDocumento = {}) {
  obterProjeto(db, projetoId);
  const nome = texto(d.nome, 'o nome do arquivo', 200).replace(/[\\/]/g, '_');
  const ext = path.extname(nome).slice(1).toLowerCase();
  const tipo = TIPOS[ext];
  if (!tipo) throw invalido(`Tipo de arquivo não aceito (.${ext}). Aceitos: ${Object.keys(TIPOS).join(', ')}.`);
  if (typeof d.conteudoBase64 !== 'string') throw invalido('Arquivo ausente.');
  const buf = Buffer.from(d.conteudoBase64, 'base64');
  if (buf.length === 0) throw invalido('Arquivo vazio.');
  if (buf.length > limiteBytes) throw invalido(`Arquivo acima do limite de ${Math.round(limiteBytes / 1048576)} MB.`);
  conferirAssinatura(tipo.classe, ext, buf);

  const limites = opcoes.limitesExtracao ?? LIMITES_EXTRACAO_PADRAO;
  const politica = opcoes.politicaInjecao ?? 'bloquear';
  let conteudoTexto = '';
  let extracao: 'ok' | 'sem_texto' | 'pendente' | 'erro' = 'ok';
  let extracaoDetalhe = '';
  if (tipo.classe === 'texto') {
    const r = limitarTexto(buf.toString('utf8').replace(/^\uFEFF/, ''), limites);
    conteudoTexto = r.texto; extracao = r.extracao; extracaoDetalhe = r.detalhe;
  } else if (tipo.classe === 'html') {
    const r = limitarTexto(htmlParaTexto(buf.toString('utf8')), limites);
    conteudoTexto = r.texto; extracao = r.extracao; extracaoDetalhe = r.detalhe;
  } else if (tipo.classe === 'imagem') {
    extracao = 'sem_texto';
  } else {
    const r = await extrairBinario(tipo.classe, ext, buf, limites);
    conteudoTexto = r.texto; extracao = r.extracao; extracaoDetalhe = r.detalhe;
  }

  const alertas = conteudoTexto ? detectarInjecao(conteudoTexto) : [];
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  fs.mkdirSync(dirArquivos, { recursive: true });
  const destino = path.join(dirArquivos, sha);
  if (!fs.existsSync(destino)) fs.writeFileSync(destino, buf, { mode: 0o600 });

  return transacao(db, () => {
    const r = db.prepare(`INSERT INTO documento (projeto_id, nome, mime, tamanho, sha256, texto, extracao, extracao_detalhe, alertas, criado_em)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(projetoId, nome, tipo.mime, buf.length, sha, conteudoTexto, extracao, extracaoDetalhe, JSON.stringify(alertas), agora());
    const id = Number(r.lastInsertRowid);
    if (conteudoTexto && extracao === 'ok') gravarTrechos(db, id, projetoId, nome, conteudoTexto);
    const bloqueado = alertas.length > 0 && politica === 'bloquear';
    auditar(db, 'documento.enviado', `documento:${id}`, { projetoId, nome, tamanho: buf.length, extracao, alertas, politicaInjecao: politica, bloqueado });
    if (bloqueado) auditar(db, 'documento.injecao_bloqueada', `documento:${id}`, { projetoId, nome, motivos: alertas, politicaInjecao: politica, momento: 'envio' });
    return obterDocumento(db, id, politica);
  });
}

function apresentar(d: any, politica: PoliticaInjecao) {
  const alertas = json<string[]>(d.alertas, []);
  return { ...d, alertas, politica_injecao: politica, bloqueado_injecao: alertas.length > 0 && politica === 'bloquear' };
}

export function obterDocumento(db: Banco, id: number, politica: PoliticaInjecao = 'bloquear') {
  const d = db.prepare('SELECT id, projeto_id, nome, mime, tamanho, sha256, extracao, extracao_detalhe, alertas, excluido, criado_em, length(texto) AS caracteres FROM documento WHERE id = ?').get(id) as any;
  if (!d || d.excluido) throw naoEncontrado('Documento');
  return apresentar(d, politica);
}

export function textoDocumento(db: Banco, id: number): { nome: string; texto: string } {
  obterDocumento(db, id);
  return db.prepare('SELECT nome, texto FROM documento WHERE id = ?').get(id) as { nome: string; texto: string };
}

export function listarDocumentos(db: Banco, projetoId: number, politica: PoliticaInjecao = 'bloquear') {
  obterProjeto(db, projetoId);
  return (db.prepare(`SELECT id, projeto_id, nome, mime, tamanho, extracao, extracao_detalhe, alertas, criado_em, length(texto) AS caracteres
                      FROM documento WHERE projeto_id = ? AND excluido = 0 ORDER BY id DESC`).all(projetoId) as any[])
    .map((d) => apresentar(d, politica));
}

export function arquivoDocumento(db: Banco, dirArquivos: string, id: number) {
  const d = obterDocumento(db, id);
  return { nome: d.nome as string, mime: d.mime as string, caminho: path.join(dirArquivos, d.sha256) };
}

export function excluirDocumento(db: Banco, id: number) {
  obterDocumento(db, id);
  transacao(db, () => {
    db.prepare('UPDATE documento SET excluido = 1 WHERE id = ?').run(id);
    apagarTrechos(db, id);
    removerIndice(db, 'documento', id);
    auditar(db, 'documento.excluido', `documento:${id}`);
  });
}
