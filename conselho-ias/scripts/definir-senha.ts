import './verificar-node.mjs'; // checagem de versão do Node (primeiro import: falha com mensagem clara)
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { carregarEnv, lerConfiguracao } from '../src/config.ts';
import { abrirBanco } from '../src/db.ts';
import { definirSenha } from '../src/seguranca/auth.ts';

carregarEnv();
const cfg = lerConfiguracao();
const mudo = new Writable({ write: (_c, _e, cb) => cb() });
const rl = readline.createInterface({ input: process.stdin, output: mudo, terminal: true });
const perguntar = (t: string) => new Promise<string>((r) => { process.stdout.write(t); rl.question('', (v) => { process.stdout.write('\n'); r(v); }); });

const senha = process.env.CONSELHO_NOVA_SENHA ?? await perguntar('Nova senha (mín. 12 caracteres): ');
const confirma = process.env.CONSELHO_NOVA_SENHA ?? await perguntar('Repita a senha: ');
rl.close();
if (senha !== confirma) { console.error('As senhas não conferem.'); process.exit(1); }
const db = abrirBanco(cfg.arquivoBanco);
try {
  definirSenha(db, senha);
  console.log('Senha definida. Sessões anteriores foram encerradas.');
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
