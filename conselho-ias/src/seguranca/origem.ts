import net from 'node:net';
import type { Configuracao } from '../config.ts';

const normalizar = (ip: string) => ip.replace(/^::ffff:/i, '');

/**
 * Origem (IP) do cliente para o bloqueio de login. Por padrão é o IP da conexão TCP.
 * Atrás de um proxy (Caddy etc.), todos os clientes pareceriam o mesmo IP: só então, e SOMENTE com
 * CONSELHO_CONFIAR_PROXY=sim e a conexão vindo de um proxy listado em CONSELHO_PROXIES_CONFIAVEIS, usamos o X-Forwarded-For.
 * Usa-se a entrada contada a partir da DIREITA (CONSELHO_PROXY_SALTOS, padrão 1 = a que o nosso proxy acrescentou), nunca a
 * da esquerda, que o cliente pode forjar. Cabeçalho ausente/curto/inválido => cai no IP da conexão.
 */
export function origemDoCliente(
  remoto: string | undefined, xff: string | string[] | undefined,
  cfg: Pick<Configuracao, 'confiarProxy' | 'proxiesConfiaveis' | 'saltosProxy'>,
): string {
  const conexao = normalizar(remoto ?? '?');
  if (!cfg.confiarProxy || !cfg.proxiesConfiaveis.map(normalizar).includes(conexao)) return conexao;
  const bruto = Array.isArray(xff) ? xff.join(',') : xff ?? '';
  const lista = bruto.split(',').map((x) => x.trim()).filter(Boolean);
  const candidato = lista[lista.length - cfg.saltosProxy];
  if (!candidato || !net.isIP(normalizar(candidato))) return conexao;
  return normalizar(candidato);
}
