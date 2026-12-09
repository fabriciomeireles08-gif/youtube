/**
 * Política de destino das chamadas pagas (allow-list). Evita que a chave de um provedor seja enviada a um
 * servidor qualquer: a variável da chave e o host de destino são fechados e validados no cadastro E no uso.
 *
 * - Provedores nativos (anthropic, openai, xai, gemini): variável fixa por tipo; URL base só a oficial (ou vazia).
 * - Provedores compatíveis (openai_compat): variável no padrão fechado CONSELHO_COMPAT_<NOME> (nunca a chave de
 *   outro provedor); host só da lista de hosts conhecidos + hosts que o DONO liberar no servidor via
 *   CONSELHO_HOSTS_COMPATIVEIS (não é editável pela API/tela); https obrigatório, porta padrão, sem credenciais,
 *   sem localhost, sem IP (literal) e sem nomes internos.
 */

export const VARIAVEL_NATIVA: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  xai: 'XAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

/** URL base aceita para cada tipo nativo (null = padrão do SDK). */
const URL_NATIVA: Record<string, string[]> = {
  anthropic: [],
  gemini: [],
  openai: ['https://api.openai.com/v1'],
  xai: ['https://api.x.ai/v1'],
};

/** Hosts de APIs compatíveis com Chat Completions conhecidos (listas fechadas, de provedores de mercado). */
export const HOSTS_COMPATIVEIS_PADRAO = [
  'api.openai.com', 'api.x.ai', 'api.groq.com', 'api.mistral.ai', 'api.deepseek.com', 'api.together.xyz',
  'api.perplexity.ai', 'openrouter.ai', 'api.fireworks.ai', 'generativelanguage.googleapis.com',
];

export const PADRAO_VARIAVEL_COMPAT = /^CONSELHO_COMPAT_[A-Z][A-Z0-9_]{1,40}$/;

/** Hosts extras liberados pelo dono no ambiente do servidor (nomes DNS; IP nunca é aceito). */
export function hostsPermitidos(env: NodeJS.ProcessEnv): string[] {
  const extras = (env.CONSELHO_HOSTS_COMPATIVEIS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...new Set([...HOSTS_COMPATIVEIS_PADRAO, ...extras])];
}

/** Rejeita IPs (v4/v6), localhost e nomes internos. Retorna o motivo ou null se o nome parece um host público. */
export function motivoHostInseguro(host: string): string | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return 'host vazio';
  if (h.includes(':') || h.startsWith('[')) return 'endereço IPv6 não é aceito';
  if (/^[0-9.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h) || /^\d+$/.test(h)) return 'endereço IP não é aceito (use o nome do host)';
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')
    || h.endsWith('.home.arpa') || h.endsWith('.corp') || !h.includes('.')) return 'host local/interno não é aceito';
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h)) return 'nome de host inválido';
  return null;
}

/** Valida a URL base de um provedor compatível. Retorna a mensagem de erro ou null se aceita. */
export function validarUrlCompativel(base: string, env: NodeJS.ProcessEnv): string | null {
  let u: URL;
  try { u = new URL(base); } catch { return 'URL base inválida.'; }
  if (u.protocol !== 'https:') return 'A URL base precisa usar HTTPS.';
  if (u.username || u.password) return 'A URL base não pode conter usuário/senha.';
  if (u.port && u.port !== '443') return 'Porta não padrão não é aceita na URL base.';
  if (u.search || u.hash) return 'A URL base não pode ter parâmetros nem fragmento.';
  const inseguro = motivoHostInseguro(u.hostname);
  if (inseguro) return `Host não aceito: ${inseguro}.`;
  if (!hostsPermitidos(env).includes(u.hostname.toLowerCase())) {
    return `Host "${u.hostname}" fora da lista de hosts permitidos. O dono do servidor pode liberá-lo em CONSELHO_HOSTS_COMPATIVEIS (arquivo .env).`;
  }
  return null;
}

export function validarVariavelCompativel(variavel: string): string | null {
  if (!PADRAO_VARIAVEL_COMPAT.test(variavel)) return 'A variável da chave de um provedor compatível deve seguir o padrão CONSELHO_COMPAT_NOME (ex.: CONSELHO_COMPAT_GROQ); nunca a variável de outro provedor.';
  return null;
}

interface ProvedorPolitica { id: string; tipo: string; base_url: string | null; variavel_chave: string }

/** Validação no USO (também protege contra linhas gravadas por fora da API). Retorna o motivo da recusa ou null. */
export function configuracaoInsegura(p: ProvedorPolitica, env: NodeJS.ProcessEnv): string | null {
  if (p.tipo === 'openai_compat') {
    if (!p.base_url) return 'Provedor compatível sem URL base.';
    return validarVariavelCompativel(p.variavel_chave) ?? validarUrlCompativel(p.base_url, env);
  }
  const esperada = VARIAVEL_NATIVA[p.tipo];
  if (!esperada) return `Tipo de provedor desconhecido: ${p.tipo}.`;
  if (p.variavel_chave !== esperada) return `Variável da chave não permitida para ${p.tipo} (esperada ${esperada}).`;
  if (p.base_url && !URL_NATIVA[p.tipo].includes(p.base_url)) return `URL base não permitida para ${p.tipo}.`;
  return null;
}
