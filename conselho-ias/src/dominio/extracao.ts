/**
 * Extração de texto no servidor, sem binário nativo.
 * PDF: pdfjs-dist 4.10.38 (Mozilla PDF.js; @napi-rs/canvas fica de fora — só renderiza).
 * Excel: exceljs 4.4.0 (.xlsx). CSV já é texto puro e não passa por biblioteca.
 * .xls (Excel 97–2003) permanece pendente: o leitor puro de JS não cobre o formato antigo.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { LIMITES_EXTRACAO_PADRAO, type LimitesExtracao } from '../config.ts';

const require = createRequire(import.meta.url);

export type StatusExtracao = 'ok' | 'sem_texto' | 'pendente' | 'erro';
export interface ResultadoExtracao { texto: string; extracao: StatusExtracao; detalhe: string }

const MAX_COLUNAS = 40;
const MAX_PLANILHAS = 30;

let pdfjsPromise: Promise<{ getDocument: (src: Record<string, unknown>) => TarefaPdf }> | undefined;

interface TarefaPdf {
  promise: Promise<DocumentoPdf>;
  destroy: () => Promise<void> | void;
}
interface DocumentoPdf {
  numPages: number;
  getPage: (n: number) => Promise<PaginaPdf>;
  destroy: () => Promise<void>;
}
interface PaginaPdf {
  getTextContent: () => Promise<{ items: { str?: string }[] }>;
  cleanup?: () => void;
}

/** Carrega o PDF.js uma vez e cala o aviso de canvas (não renderizamos página). */
function carregarPdfjs() {
  pdfjsPromise ??= (async () => {
    const original = console.log;
    console.log = (...args: unknown[]) => {
      const m = String(args[0] ?? '');
      if (m.startsWith('Warning: Cannot load') || m.startsWith('Warning: Cannot polyfill') || m.startsWith('Warning: Cannot access')) return;
      original.apply(console, args);
    };
    try {
      return await import('pdfjs-dist/legacy/build/pdf.mjs') as { getDocument: (src: Record<string, unknown>) => TarefaPdf };
    } finally {
      console.log = original;
    }
  })();
  return pdfjsPromise;
}

function diretorioFontesPdf(): string {
  const raiz = path.dirname(require.resolve('pdfjs-dist/package.json'));
  return path.join(raiz, 'standard_fonts') + path.sep;
}

export function comPrazo<T>(promessa: Promise<T>, ms: number, mensagem: string): Promise<T> {
  if (!(ms > 0)) return Promise.reject(new Error(mensagem));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error(mensagem)), ms);
  });
  return Promise.race([promessa, limite]).finally(() => { if (timer) clearTimeout(timer); });
}

function mensagemCurta(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim();
  return m.slice(0, 240) || 'falha desconhecida';
}

function msgTempo(limites: LimitesExtracao): string {
  return `Extração interrompida: passou de ${limites.tempoMs} ms.`;
}

function cortarTexto(texto: string, max: number): { texto: string; cortado: boolean } {
  if (texto.length <= max) return { texto, cortado: false };
  return { texto: texto.slice(0, max), cortado: true };
}

function finalizar(texto: string, limites: LimitesExtracao, notas: string[]): ResultadoExtracao {
  const limpo = texto.replace(/\n{3,}/g, '\n\n').trim();
  if (!limpo) return { texto: '', extracao: 'sem_texto', detalhe: notas.filter(Boolean).join(' ') };
  const c = cortarTexto(limpo, limites.maxCaracteres);
  if (c.cortado) notas.push(`Texto cortado em ${limites.maxCaracteres} caracteres.`);
  return { texto: c.texto, extracao: 'ok', detalhe: notas.filter(Boolean).join(' ') };
}

/** Aplica o teto de caracteres a texto que já está em claro (txt, csv, md, json, html). */
export function limitarTexto(texto: string, limites: LimitesExtracao = LIMITES_EXTRACAO_PADRAO): ResultadoExtracao {
  return finalizar(texto, limites, []);
}

function erroDePdf(e: unknown, limites: LimitesExtracao): ResultadoExtracao {
  const m = mensagemCurta(e);
  if (m.startsWith('Extração interrompida')) return { texto: '', extracao: 'erro', detalhe: m };
  if (/password/i.test(m)) return { texto: '', extracao: 'erro', detalhe: 'PDF protegido por senha. Remova a senha e envie de novo.' };
  if (/invalid pdf|xref|structure|header/i.test(m)) return { texto: '', extracao: 'erro', detalhe: 'PDF inválido ou corrompido.' };
  return { texto: '', extracao: 'erro', detalhe: `Falha ao ler o PDF: ${m}` };
}

async function extrairPdf(buf: Buffer, limites: LimitesExtracao): Promise<ResultadoExtracao> {
  const lib = await carregarPdfjs();
  const inicio = Date.now();
  const restante = () => limites.tempoMs - (Date.now() - inicio);
  const tarefa = lib.getDocument({
    data: new Uint8Array(buf),
    verbosity: 0,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: diretorioFontesPdf(),
  });
  let doc: DocumentoPdf | undefined;
  try {
    doc = await comPrazo(tarefa.promise, restante(), msgTempo(limites));
    const total = doc.numPages;
    const ate = Math.min(total, limites.maxPaginas);
    const partes: string[] = [];
    for (let i = 1; i <= ate; i++) {
      const pagina = await comPrazo(doc.getPage(i), restante(), msgTempo(limites));
      try {
        const conteudo = await comPrazo(pagina.getTextContent(), restante(), msgTempo(limites));
        const linha = conteudo.items.map((it) => it.str ?? '').join(' ').replace(/[ \t]+/g, ' ').trim();
        if (linha) partes.push(linha);
      } finally {
        pagina.cleanup?.();
      }
    }
    const notas: string[] = [];
    if (total > ate) notas.push(`Extraídas ${ate} de ${total} páginas (limite de ${limites.maxPaginas}).`);
    const resultado = finalizar(partes.join('\n\n'), limites, notas);
    if (resultado.extracao === 'sem_texto') {
      resultado.detalhe = [resultado.detalhe, 'PDF sem texto selecionável (pode ser digitalizado).'].filter(Boolean).join(' ');
    }
    return resultado;
  } catch (e) {
    return erroDePdf(e, limites);
  } finally {
    await doc?.destroy?.().catch(() => {});
    await Promise.resolve(tarefa.destroy?.()).catch(() => {});
  }
}

function textoCelula(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  if (typeof valor === 'object') {
    const o = valor as { text?: unknown; result?: unknown; richText?: { text?: string }[] };
    if (typeof o.text === 'string') return o.text;
    if (Array.isArray(o.richText)) return o.richText.map((p) => p.text ?? '').join('');
    if (o.result !== undefined && o.result !== null && typeof o.result !== 'object') return String(o.result);
    return '';
  }
  return String(valor);
}

function erroDePlanilha(e: unknown): ResultadoExtracao {
  const m = mensagemCurta(e);
  if (m.startsWith('Extração interrompida')) return { texto: '', extracao: 'erro', detalhe: m };
  if (/password|encrypt/i.test(m)) return { texto: '', extracao: 'erro', detalhe: 'Planilha protegida por senha. Remova a senha e envie de novo.' };
  if (/central directory|zip|invalid|corrupt/i.test(m)) return { texto: '', extracao: 'erro', detalhe: 'Planilha inválida ou corrompida.' };
  return { texto: '', extracao: 'erro', detalhe: `Falha ao ler a planilha: ${m}` };
}

async function extrairXlsx(buf: Buffer, limites: LimitesExtracao): Promise<ResultadoExtracao> {
  const inicio = Date.now();
  const restante = () => limites.tempoMs - (Date.now() - inicio);
  try {
    const wb = new ExcelJS.Workbook();
    await comPrazo(wb.xlsx.load(buf), restante(), msgTempo(limites));
    const partes: string[] = [];
    let linhas = 0;
    let truncouLinha = false;
    let truncouColuna = false;
    let folhas = 0;
    let truncouFolha = false;
    wb.eachSheet((sheet) => {
      if (folhas >= MAX_PLANILHAS) { truncouFolha = true; return; }
      folhas++;
      if (linhas >= limites.maxLinhas) { truncouLinha = true; return; }
      partes.push(`# ${sheet.name}`);
      const ultima = sheet.rowCount;
      for (let n = 1; n <= ultima; n++) {
        if (linhas >= limites.maxLinhas) { truncouLinha = true; break; }
        if (Date.now() - inicio > limites.tempoMs) throw new Error(msgTempo(limites));
        const row = sheet.getRow(n);
        if (!row.hasValues) continue;
        const vals: string[] = [];
        row.eachCell({ includeEmpty: false }, (cell, col) => {
          if (col > MAX_COLUNAS) { truncouColuna = true; return; }
          vals.push(textoCelula(cell.value).replace(/[\t\r\n]+/g, ' ').trim());
        });
        if (vals.some((v) => v !== '')) {
          partes.push(vals.join('\t'));
          linhas++;
        }
      }
    });
    const notas: string[] = [];
    if (truncouLinha) notas.push(`Extraídas ${linhas} linhas (limite de ${limites.maxLinhas}).`);
    if (truncouColuna) notas.push(`Colunas além da ${MAX_COLUNAS} foram ignoradas.`);
    if (truncouFolha) notas.push(`Planilhas além de ${MAX_PLANILHAS} foram ignoradas.`);
    return finalizar(partes.join('\n'), limites, notas);
  } catch (e) {
    return erroDePlanilha(e);
  }
}

/** Extrai PDF ou planilha. Texto/HTML/imagem ficam com o chamador. Nunca lança: falha vira extracao=erro. */
export async function extrairBinario(classe: string, ext: string, buf: Buffer, limites: LimitesExtracao = LIMITES_EXTRACAO_PADRAO): Promise<ResultadoExtracao> {
  try {
    if (classe === 'pdf') return await extrairPdf(buf, limites);
    if (classe === 'planilha' && ext === 'xlsx') return await extrairXlsx(buf, limites);
    if (classe === 'planilha') {
      return { texto: '', extracao: 'pendente', detalhe: 'Formato .xls (Excel 97–2003) ainda não tem extrator. Envie .xlsx ou .csv.' };
    }
    return { texto: '', extracao: 'pendente', detalhe: 'Sem extrator para este tipo.' };
  } catch (e) {
    return { texto: '', extracao: 'erro', detalhe: `Falha na extração: ${mensagemCurta(e)}` };
  }
}
