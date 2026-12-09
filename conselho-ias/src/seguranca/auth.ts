import crypto from 'node:crypto';
import { agora, type Banco } from '../db.ts';
import { auditar } from './auditoria.ts';

const N = 16384, R = 8, P = 1, TAM = 64;
const DURACAO_MS = 12 * 3600_000;
const INATIVIDADE_MS = 2 * 3600_000;
export const COOKIE = 'conselho_sessao';

export function gerarHashSenha(senha: string): string {
  if (senha.length < 12) throw new Error('A senha precisa ter ao menos 12 caracteres.');
  const sal = crypto.randomBytes(16);
  const hash = crypto.scryptSync(senha, sal, TAM, { N, r: R, p: P });
  return `scrypt$${N}$${sal.toString('base64')}$${hash.toString('base64')}`;
}

export function conferirSenha(senha: string, guardado: string): boolean {
  const [alg, n, sal, hash] = guardado.split('$');
  if (alg !== 'scrypt') return false;
  const esperado = Buffer.from(hash, 'base64');
  const calc = crypto.scryptSync(senha, Buffer.from(sal, 'base64'), esperado.length, { N: Number(n), r: R, p: P });
  return crypto.timingSafeEqual(calc, esperado);
}

export function definirSenha(db: Banco, senha: string): void {
  const h = gerarHashSenha(senha);
  db.prepare(`INSERT INTO configuracao (chave, valor) VALUES ('senha_hash', ?)
              ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`).run(h);
  db.prepare('DELETE FROM sessao_login').run();
  auditar(db, 'senha.definida', 'usuario');
}

export function senhaDefinida(db: Banco): boolean {
  return !!db.prepare("SELECT 1 FROM configuracao WHERE chave = 'senha_hash'").get();
}

const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/**
 * Limite de tentativas por origem: 5 falhas em 15 minutos bloqueiam por 15 minutos.
 * O contador fica no banco (tabela login_tentativa): sobrevive a reinício do servidor.
 * "Origem" = IP do cliente (ver origemDoCliente: atrás de proxy só vale X-Forwarded-For se configurado).
 */
const JANELA_MS = 15 * 60_000;
const MAX_FALHAS = 5;

export function entrar(db: Banco, senha: string, origem: string): { token: string } | { erro: string } {
  const t = db.prepare('SELECT falhas, desde_ms FROM login_tentativa WHERE origem = ?').get(origem) as { falhas: number; desde_ms: number } | undefined;
  if (t && t.falhas >= MAX_FALHAS && Date.now() - t.desde_ms < JANELA_MS) {
    return { erro: 'Muitas tentativas. Aguarde 15 minutos.' };
  }
  const reg = db.prepare("SELECT valor FROM configuracao WHERE chave = 'senha_hash'").get() as { valor: string } | undefined;
  if (!reg) return { erro: 'Senha ainda não definida. Execute: npm run definir-senha' };
  if (typeof senha !== 'string' || !conferirSenha(senha, reg.valor)) {
    const dentro = t && Date.now() - t.desde_ms < JANELA_MS;
    db.prepare(`INSERT INTO login_tentativa (origem, falhas, desde_ms) VALUES (?, 1, ?)
                ON CONFLICT(origem) DO UPDATE SET falhas = ?, desde_ms = ?`)
      .run(origem, Date.now(), dentro ? t.falhas + 1 : 1, dentro ? t.desde_ms : Date.now());
    db.prepare('DELETE FROM login_tentativa WHERE desde_ms < ?').run(Date.now() - JANELA_MS);
    auditar(db, 'login.falha', origem);
    return { erro: 'Senha incorreta.' };
  }
  db.prepare('DELETE FROM login_tentativa WHERE origem = ?').run(origem);
  const token = crypto.randomBytes(32).toString('base64url');
  const ag = agora();
  db.prepare('INSERT INTO sessao_login (token_hash, criado_em, expira_em, ultimo_uso) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), ag, new Date(Date.now() + DURACAO_MS).toISOString(), ag);
  auditar(db, 'login.ok', origem);
  return { token };
}

export function validarSessao(db: Banco, token: string | undefined): boolean {
  if (!token) return false;
  const h = hashToken(token);
  const s = db.prepare('SELECT expira_em, ultimo_uso FROM sessao_login WHERE token_hash = ?').get(h) as
    | { expira_em: string; ultimo_uso: string } | undefined;
  if (!s) return false;
  const agoraMs = Date.now();
  if (Date.parse(s.expira_em) < agoraMs || Date.parse(s.ultimo_uso) + INATIVIDADE_MS < agoraMs) {
    db.prepare('DELETE FROM sessao_login WHERE token_hash = ?').run(h);
    return false;
  }
  db.prepare('UPDATE sessao_login SET ultimo_uso = ? WHERE token_hash = ?').run(agora(), h);
  return true;
}

export function sair(db: Banco, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM sessao_login WHERE token_hash = ?').run(hashToken(token));
}
