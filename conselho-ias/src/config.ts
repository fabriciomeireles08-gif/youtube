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
  };
}
