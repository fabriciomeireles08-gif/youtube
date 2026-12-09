import type { Configuracao } from '../config.ts';
import { AdaptadorAnthropic } from './anthropic.ts';
import { AdaptadorGemini } from './gemini.ts';
import { AdaptadorCompativel, AdaptadorResponses } from './openai.ts';
import { configuracaoInsegura } from './politica.ts';
import type { Adaptador } from './tipos.ts';

export interface Provedor {
  id: string;
  nome: string;
  tipo: 'anthropic' | 'openai' | 'xai' | 'gemini' | 'openai_compat';
  base_url: string | null;
  variavel_chave: string;
  habilitado: number;
  autorizado_em: string | null;
  limite_gasto_usd: number | null;
}

export type FabricaAdaptador = (p: Provedor, chave: string) => Adaptador;

export const fabricaPadrao: FabricaAdaptador = (p, chave) => {
  switch (p.tipo) {
    case 'anthropic': return new AdaptadorAnthropic(chave);
    case 'openai': return new AdaptadorResponses('openai', chave, p.base_url);
    case 'xai': return new AdaptadorResponses('xai', chave, p.base_url || 'https://api.x.ai/v1');
    case 'gemini': return new AdaptadorGemini(chave);
    case 'openai_compat':
      if (!p.base_url) throw new Error('Provedor compatível sem URL base.');
      return new AdaptadorCompativel(chave, p.base_url);
  }
};

export type Situacao =
  | { modo: 'real'; adaptador: Adaptador }
  | { modo: 'demonstracao'; motivo: string }
  | { modo: 'indisponivel'; motivo: string };

/** Pendências que impedem a conexão real (vazio = conectável). Chave nunca é lida para a tela. */
export function pendenciasConexao(p: Provedor, cfg: Configuracao, env: NodeJS.ProcessEnv): string[] {
  const falta: string[] = [];
  if (!p.habilitado) falta.push('provedor desabilitado');
  const insegura = configuracaoInsegura(p, env);
  if (insegura) falta.push(`configuração de destino recusada: ${insegura}`);
  if (!env[p.variavel_chave]) falta.push(`variável ${p.variavel_chave} não configurada no servidor`);
  if (!cfg.permitirChamadasPagas) falta.push('CONSELHO_PERMITIR_CHAMADAS_PAGAS diferente de "sim"');
  if (!p.autorizado_em) falta.push('uso não autorizado no painel de integrações');
  return falta;
}

/**
 * Três travas antes de qualquer chamada paga: chave no ambiente do servidor, interruptor geral
 * e autorização explícita do provedor no painel. Sem as três, o agente fica em demonstração (rotulada)
 * ou indisponível — nunca finge ser real.
 */
export function situacaoProvedor(p: Provedor, cfg: Configuracao, env: NodeJS.ProcessEnv, fabrica: FabricaAdaptador): Situacao {
  if (!p.habilitado) return { modo: 'indisponivel', motivo: 'Provedor desabilitado.' };
  // Destino fora da política (variável/URL): nunca vira real nem demonstração enganosa — fica indisponível.
  const insegura = configuracaoInsegura(p, env);
  if (insegura) return { modo: 'indisponivel', motivo: `Configuração de destino recusada: ${insegura}` };
  const falta = pendenciasConexao(p, cfg, env);
  if (falta.length === 0) {
    try {
      return { modo: 'real', adaptador: fabrica(p, env[p.variavel_chave] ?? '') };
    } catch (e) {
      return { modo: 'indisponivel', motivo: (e as Error).message };
    }
  }
  if (cfg.modoDemonstracao) return { modo: 'demonstracao', motivo: `Sem conexão real: ${falta.join('; ')}.` };
  return { modo: 'indisponivel', motivo: `Não conectado: ${falta.join('; ')}.` };
}
