export class ErroNegocio extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}
export const naoEncontrado = (o: string) => new ErroNegocio(404, `${o} não encontrado(a).`);
export const invalido = (m: string) => new ErroNegocio(400, m);

export function texto(v: unknown, campo: string, max = 2000, obrigatorio = true): string {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw invalido(`Informe ${campo}.`);
    return '';
  }
  if (typeof v !== 'string') throw invalido(`${campo} inválido(a).`);
  const t = v.trim();
  if (obrigatorio && !t) throw invalido(`Informe ${campo}.`);
  if (t.length > max) throw invalido(`${campo} excede ${max} caracteres.`);
  return t;
}

export function numeroOpcional(v: unknown, campo: string, min = 0): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) throw invalido(`${campo} inválido(a).`);
  return n;
}
