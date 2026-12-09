import '../scripts/verificar-node.mjs'; // checagem de versão do Node (primeiro import: falha com mensagem clara)
import http from 'node:http';
import { carregarEnv, lerConfiguracao } from './config.ts';
import { abrirBanco } from './db.ts';
import { semear } from './dominio/semente.ts';
import { criarApp } from './http/app.ts';
import { fabricaPadrao } from './provedores/registro.ts';
import { senhaDefinida } from './seguranca/auth.ts';

carregarEnv();
const cfg = lerConfiguracao();
const db = abrirBanco(cfg.arquivoBanco);
semear(db);
const app = criarApp({ db, cfg, env: process.env, fabrica: fabricaPadrao });

const servidor = http.createServer((req, res) => { void app.tratar(req, res); });
servidor.listen(cfg.porta, cfg.host, () => {
  console.log(`Conselho de IAs em http://${cfg.host}:${cfg.porta}`);
  console.log(`Chamadas pagas: ${cfg.permitirChamadasPagas ? 'PERMITIDAS (ainda exigem autorização por provedor no painel)' : 'BLOQUEADAS'}`);
  console.log(`Modo demonstração: ${cfg.modoDemonstracao ? 'ativo (respostas rotuladas, sem IA)' : 'desligado'}`);
  if (app.recuperadas) console.log(`${app.recuperadas} execução(ões) interrompida(s) no último desligamento: podem ser retomadas na interface.`);
  if (!senhaDefinida(db)) console.log('ATENÇÃO: defina a senha de acesso com "npm run definir-senha" antes de entrar.');
});

for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sinal, () => { servidor.close(); db.close(); process.exit(0); });
}
