import fs from 'node:fs';
import path from 'node:path';

/** Lê .env (KEY=valor) sem sobrescrever variáveis já definidas no ambiente. */
export function carregarEnv(arquivo = path.resolve('.env')): void {
  if (!fs.existsSync(arquivo)) return;
  for (const linha of fs.readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || linha.trim().startsWith('#')) continue;
    let valor = m[2];
    if (/^".*"$|^'.*'$/.test(valor)) valor = valor.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = valor;
  }
}

export interface Configuracao {
  porta: number;
  host: string;
  arquivoBanco: string;
  dirArquivos: string;
  /** Interruptor geral: sem "sim", nenhuma chamada paga é feita, mesmo com chave configurada. */
  permitirChamadasPagas: boolean;
  /** Modo demonstração: agentes sem provedor conectado respondem com texto de demonstração ROTULADO. */
  modoDemonstracao: boolean;
  /** Atraso entre pedaços do texto de demonstração (ms). 0 nos testes. */
  atrasoDemonstracaoMs: number;
  cookieSeguro: boolean;
  limiteUploadBytes: number;
  /** Tetos PADRÃO de gasto (US$). Valem quando a sessão/projeto/provedor não tem teto próprio. NaN = valor inválido no .env (bloqueia tudo). */
  limiteSessaoUsd: number;
  limiteProjetoMensalUsd: number;
  limiteProvedorMensalUsd: number;
  /** Confiar em X-Forwarded-For (só quando a conexão vem de um proxy listado). */
  confiarProxy: boolean;
  proxiesConfiaveis: string[];
  saltosProxy: number;
  /** Documento com alerta de prompt injection: bloquear (não envia ao modelo) ou só alertar. */
  politicaInjecao: PoliticaInjecao;
  limitesExtracao: LimitesExtracao;
}

export type PoliticaInjecao = 'alertar' | 'bloquear';

export interface LimitesExtracao {
  maxPaginas: number;
  maxLinhas: number;
  maxCaracteres: number;
  tempoMs: number;
}

export const LIMITES_EXTRACAO_PADRAO: LimitesExtracao = {
  maxPaginas: 40,
  maxLinhas: 5_000,
  maxCaracteres: 200_000,
  tempoMs: 8_000,
};

/** Valor ausente ou desconhecido fica em bloquear (não envia o documento ao modelo). */
export function lerPoliticaInjecao(valor: string | undefined): PoliticaInjecao {
  return (valor ?? '').trim().toLowerCase() === 'alertar' ? 'alertar' : 'bloquear';
}

function inteiroNaFaixa(valor: string | undefined, padrao: number, min: number, max: number): number {
  if (valor === undefined || valor.trim() === '') return padrao;
  const n = Number(valor.trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
}

export const LIMITES_PADRAO = { sessao: 1, projetoMensal: 10, provedorMensal: 20 };

/** Lê um teto em US$ do ambiente. Ausente/vazio = padrão; inválido (texto, negativo) = NaN, o que BLOQUEIA (fail-closed). */
function teto(valor: string | undefined, padrao: number): number {
  if (valor === undefined || valor.trim() === '') return padrao;
  const n = Number(valor.trim().replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
}

export function lerConfiguracao(env: NodeJS.ProcessEnv = process.env): Configuracao {
  const dirDados = env.CONSELHO_DIR_DADOS || path.resolve('dados');
  return {
    porta: Number(env.CONSELHO_PORTA || 3100),
    host: env.CONSELHO_HOST || '127.0.0.1',
    arquivoBanco: env.CONSELHO_BANCO || path.join(dirDados, 'conselho.db'),
    dirArquivos: path.join(dirDados, 'arquivos'),
    permitirChamadasPagas: env.CONSELHO_PERMITIR_CHAMADAS_PAGAS === 'sim',
    modoDemonstracao: env.CONSELHO_MODO_DEMONSTRACAO !== 'nao',
    atrasoDemonstracaoMs: Number(env.CONSELHO_ATRASO_DEMO_MS ?? 25),
    cookieSeguro: env.CONSELHO_COOKIE_SEGURO === 'sim',
    limiteUploadBytes: Number(env.CONSELHO_LIMITE_UPLOAD_MB || 15) * 1024 * 1024,
    limiteSessaoUsd: teto(env.CONSELHO_LIMITE_SESSAO_USD, LIMITES_PADRAO.sessao),
    limiteProjetoMensalUsd: teto(env.CONSELHO_LIMITE_PROJETO_MES_USD, LIMITES_PADRAO.projetoMensal),
    limiteProvedorMensalUsd: teto(env.CONSELHO_LIMITE_PROVEDOR_MES_USD, LIMITES_PADRAO.provedorMensal),
    confiarProxy: env.CONSELHO_CONFIAR_PROXY === 'sim',
    proxiesConfiaveis: (env.CONSELHO_PROXIES_CONFIAVEIS || '127.0.0.1,::1').split(',').map((x) => x.trim()).filter(Boolean),
    saltosProxy: Math.max(1, Math.floor(Number(env.CONSELHO_PROXY_SALTOS || 1)) || 1),
    politicaInjecao: lerPoliticaInjecao(env.CONSELHO_POLITICA_INJECAO),
    limitesExtracao: {
      maxPaginas: inteiroNaFaixa(env.CONSELHO_EXTRACAO_MAX_PAGINAS, LIMITES_EXTRACAO_PADRAO.maxPaginas, 1, 200),
      maxLinhas: inteiroNaFaixa(env.CONSELHO_EXTRACAO_MAX_LINHAS, LIMITES_EXTRACAO_PADRAO.maxLinhas, 1, 50_000),
      maxCaracteres: inteiroNaFaixa(env.CONSELHO_EXTRACAO_MAX_CARACTERES, LIMITES_EXTRACAO_PADRAO.maxCaracteres, 1_000, 500_000),
      tempoMs: inteiroNaFaixa(env.CONSELHO_EXTRACAO_TEMPO_MS, LIMITES_EXTRACAO_PADRAO.tempoMs, 500, 60_000),
    },
  };
}
