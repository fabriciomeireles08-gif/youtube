/** Remove padrões de chaves de API de qualquer texto que vá para log, auditoria ou tela. */
const PADROES: RegExp[] = [
  /sk-ant-[A-Za-z0-9_\-]{10,}/g,
  /sk-(proj-)?[A-Za-z0-9_\-]{16,}/g,
  /xai-[A-Za-z0-9_\-]{16,}/g,
  /AIza[0-9A-Za-z_\-]{30,}/g,
  /(api[_-]?key|authorization|x-api-key)(["'\s:=]+)(Bearer\s+)?[A-Za-z0-9_\-.]{12,}/gi,
];

export function redigir(texto: string): string {
  let t = texto;
  for (const p of PADROES) t = t.replace(p, (m, a, b) => (a && b !== undefined && /key|auth/i.test(a) ? `${a}${b}[REDIGIDO]` : '[REDIGIDO]'));
  return t;
}

/** Mensagem de erro segura para tela/log: sem segredos e curta. */
export function erroSeguro(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return redigir(msg).slice(0, 500);
}
