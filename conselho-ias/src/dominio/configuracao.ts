import type { Configuracao } from '../config.ts';
import { agora, transacao, type Banco } from '../db.ts';
import { validarUrlCompativel, validarVariavelCompativel } from '../provedores/politica.ts';
import { pendenciasConexao, type Provedor } from '../provedores/registro.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { invalido, naoEncontrado, numeroOpcional, texto } from './erros.ts';
import { obterProjeto } from './workspace.ts';

export interface Agente {
  id: string; nome: string; funcao: string; instrucoes: string; provedor_id: string; modelo: string; cor: string;
  coordenador: number; ativo: number; ordem: number; max_tokens_saida: number;
}

export function listarAgentes(db: Banco): Agente[] {
  return db.prepare('SELECT * FROM agente ORDER BY ordem, id').all() as unknown as Agente[];
}

export function obterAgente(db: Banco, id: string): Agente {
  const a = db.prepare('SELECT * FROM agente WHERE id = ?').get(id) as Agente | undefined;
  if (!a) throw naoEncontrado('Agente');
  return a;
}

export function coordenador(db: Banco): Agente | undefined {
  return db.prepare('SELECT * FROM agente WHERE coordenador = 1').get() as Agente | undefined;
}

function dadosAgente(db: Banco, d: Record<string, unknown>, atual?: Agente) {
  const provedor_id = d.provedor_id !== undefined ? texto(d.provedor_id, 'o provedor', 40) : atual!.provedor_id;
  obterProvedor(db, provedor_id);
  const cor = d.cor !== undefined ? texto(d.cor, 'a cor', 7) : atual?.cor ?? '#64748b';
  if (!/^#[0-9a-fA-F]{6}$/.test(cor)) throw invalido('Cor deve estar no formato #RRGGBB.');
  const max = d.max_tokens_saida !== undefined ? Number(d.max_tokens_saida) : atual?.max_tokens_saida ?? 4000;
  if (!Number.isInteger(max) || max < 256 || max > 64000) throw invalido('Máximo de tokens de saída entre 256 e 64000.');
  return {
    nome: d.nome !== undefined ? texto(d.nome, 'o nome', 40) : atual!.nome,
    funcao: d.funcao !== undefined ? texto(d.funcao, 'a função', 200) : atual!.funcao,
    instrucoes: d.instrucoes !== undefined ? texto(d.instrucoes, 'as instruções', 6000) : atual!.instrucoes,
    provedor_id,
    modelo: d.modelo !== undefined ? texto(d.modelo, 'o modelo', 80) : atual!.modelo,
    cor,
    ativo: d.ativo !== undefined ? (d.ativo ? 1 : 0) : atual?.ativo ?? 1,
    max_tokens_saida: max,
  };
}

export function atualizarAgente(db: Banco, id: string, d: Record<string, unknown>): Agente {
  const atual = obterAgente(db, id);
  const v = dadosAgente(db, d, atual);
  if (atual.coordenador && !v.ativo) throw invalido('A coordenadora não pode ser desativada.');
  db.prepare(`UPDATE agente SET nome=?, funcao=?, instrucoes=?, provedor_id=?, modelo=?, cor=?, ativo=?, max_tokens_saida=?, atualizado_em=? WHERE id=?`)
    .run(v.nome, v.funcao, v.instrucoes, v.provedor_id, v.modelo, v.cor, v.ativo, v.max_tokens_saida, agora(), id);
  auditar(db, 'agente.alterado', `agente:${id}`, { provedor: v.provedor_id, modelo: v.modelo, ativo: v.ativo });
  return obterAgente(db, id);
}

export function criarAgente(db: Banco, d: Record<string, unknown>): Agente {
  const id = texto(d.id, 'o identificador (@nome)', 30).toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(id)) throw invalido('Identificador: letras minúsculas, números e _ (começando com letra).');
  if (db.prepare('SELECT 1 FROM agente WHERE id = ?').get(id)) throw invalido('Já existe um agente com esse identificador.');
  const v = dadosAgente(db, { nome: d.nome, funcao: d.funcao, instrucoes: d.instrucoes, modelo: d.modelo, ...d });
  db.prepare(`INSERT INTO agente (id, nome, funcao, instrucoes, provedor_id, modelo, cor, ativo, max_tokens_saida, ordem, atualizado_em)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 50, ?)`)
    .run(id, v.nome, v.funcao, v.instrucoes, v.provedor_id, v.modelo, v.cor, v.ativo, v.max_tokens_saida, agora());
  auditar(db, 'agente.criado', `agente:${id}`, { provedor: v.provedor_id, modelo: v.modelo });
  return obterAgente(db, id);
}

export function obterProvedor(db: Banco, id: string): Provedor {
  const p = db.prepare('SELECT * FROM provedor WHERE id = ?').get(id) as Provedor | undefined;
  if (!p) throw naoEncontrado('Provedor');
  return p;
}

/** Visão segura do provedor para a tela: nunca inclui a chave, só se ela existe no servidor. */
export function listarProvedores(db: Banco, cfg: Configuracao, env: NodeJS.ProcessEnv) {
  const ordem = ['anthropic', 'openai', 'xai', 'gemini'];
  const pos = (id: string) => (ordem.indexOf(id) + 1 || 99);
  const provs = (db.prepare('SELECT * FROM provedor ORDER BY criado_em, id').all() as unknown as Provedor[]).sort((a, b) => pos(a.id) - pos(b.id));
  return provs.map((p) => {
    const pend = pendenciasConexao(p, cfg, env);
    return {
      ...p,
      chave_configurada: !pend.some((x) => x.startsWith('configuração de destino recusada')) && !!env[p.variavel_chave],
      pendencias: pend,
      situacao: pend.length === 0 ? 'conectado' : cfg.modoDemonstracao && p.habilitado && !pend.some((x) => x.startsWith('configuração de destino recusada')) ? 'demonstracao' : 'indisponivel',
      gasto_real_usd: (db.prepare(`SELECT COALESCE(SUM(COALESCE(custo_usd, custo_estimado_usd)),0) AS t FROM mensagem WHERE provedor_id = ? AND origem = 'real'`).get(p.id) as { t: number }).t,
      precos: db.prepare('SELECT * FROM modelo_preco WHERE provedor_id = ? ORDER BY modelo').all(p.id),
    };
  });
}

export function atualizarProvedor(db: Banco, id: string, d: Record<string, unknown>) {
  const p = obterProvedor(db, id);
  const habilitado = d.habilitado !== undefined ? (d.habilitado ? 1 : 0) : p.habilitado;
  const limite = d.limite_gasto_usd !== undefined ? numeroOpcional(d.limite_gasto_usd, 'limite de gasto') : p.limite_gasto_usd;
  let autorizado = p.autorizado_em;
  if (d.autorizar === true) {
    if (d.confirmacao !== 'AUTORIZO') throw invalido('Para autorizar chamadas pagas, digite AUTORIZO.');
    autorizado = agora();
  }
  if (d.autorizar === false) autorizado = null;
  db.prepare('UPDATE provedor SET habilitado = ?, limite_gasto_usd = ?, autorizado_em = ? WHERE id = ?').run(habilitado, limite, autorizado, id);
  auditar(db, 'provedor.alterado', `provedor:${id}`, { habilitado, limite, autorizado: !!autorizado });
  return obterProvedor(db, id);
}

export function criarProvedorCompativel(db: Banco, d: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env) {
  const id = texto(d.id, 'o identificador', 30).toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(id)) throw invalido('Identificador inválido.');
  const base = texto(d.base_url, 'a URL base', 300);
  const erroUrl = validarUrlCompativel(base, env);
  if (erroUrl) throw invalido(erroUrl);
  const variavel = texto(d.variavel_chave, 'a variável de ambiente da chave', 60);
  const erroVar = validarVariavelCompativel(variavel);
  if (erroVar) throw invalido(erroVar);
  if (db.prepare('SELECT 1 FROM provedor WHERE variavel_chave = ?').get(variavel)) throw invalido('Essa variável de chave já é usada por outro provedor.');
  db.prepare(`INSERT INTO provedor (id, nome, tipo, base_url, variavel_chave, criado_em) VALUES (?, ?, 'openai_compat', ?, ?, ?)`)
    .run(id, texto(d.nome, 'o nome', 60), base, variavel, agora());
  auditar(db, 'provedor.criado', `provedor:${id}`, { base_url: base, variavel_chave: variavel });
  return obterProvedor(db, id);
}

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
function dataOpcional(v: unknown, campo: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !DATA_ISO.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw invalido(`${campo} inválida (use AAAA-MM-DD).`);
  return v;
}

/**
 * Cadastra/atualiza um preço. Vigência opcional (vigente_de/vigente_ate, AAAA-MM-DD, inclusivas): o mesmo modelo pode ter
 * vários períodos. Prompt longo opcional (limiar + tarifas longas): sem tarifa longa, acima do limiar a chamada é bloqueada.
 */
export function definirPreco(db: Banco, provedorId: string, d: Record<string, unknown>) {
  obterProvedor(db, provedorId);
  const modelo = texto(d.modelo, 'o modelo', 80);
  const ent = numeroOpcional(d.entrada_usd_mtok, 'preço de entrada');
  const sai = numeroOpcional(d.saida_usd_mtok, 'preço de saída');
  if (ent === null || sai === null) throw invalido('Informe os preços de entrada e saída.');
  const de = dataOpcional(d.vigente_de, 'Data de início') ?? '2000-01-01';
  const ate = dataOpcional(d.vigente_ate, 'Data de fim');
  if (ate && ate < de) throw invalido('A data de fim não pode ser anterior à de início.');
  const limiar = numeroOpcional(d.limiar_entrada_tokens, 'limiar de prompt longo', 1);
  const entL = numeroOpcional(d.entrada_longa_usd_mtok, 'preço de entrada (prompt longo)');
  const saiL = numeroOpcional(d.saida_longa_usd_mtok, 'preço de saída (prompt longo)');
  if ((entL !== null || saiL !== null) && limiar === null) throw invalido('Tarifa de prompt longo exige o limiar de tokens.');
  const confianca = d.confianca === undefined || d.confianca === '' ? 'oficial' : String(d.confianca);
  if (!['oficial', 'secundaria', 'hipotese'].includes(confianca)) throw invalido('Confiança deve ser oficial, secundaria ou hipotese.');
  db.prepare(`INSERT INTO modelo_preco (provedor_id, modelo, vigente_de, vigente_ate, entrada_usd_mtok, saida_usd_mtok, limiar_entrada_tokens, entrada_longa_usd_mtok, saida_longa_usd_mtok, fonte, consultado_em, confianca)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(provedor_id, modelo, vigente_de) DO UPDATE SET vigente_ate = excluded.vigente_ate, entrada_usd_mtok = excluded.entrada_usd_mtok,
                saida_usd_mtok = excluded.saida_usd_mtok, limiar_entrada_tokens = excluded.limiar_entrada_tokens, entrada_longa_usd_mtok = excluded.entrada_longa_usd_mtok,
                saida_longa_usd_mtok = excluded.saida_longa_usd_mtok, fonte = excluded.fonte, consultado_em = excluded.consultado_em, confianca = excluded.confianca`)
    .run(provedorId, modelo, de, ate, ent, sai, limiar, entL, saiL, texto(d.fonte, 'a fonte', 300, false) || 'informado pelo usuário', agora().slice(0, 10), confianca);
  auditar(db, 'preco.definido', `${provedorId}/${modelo}`, { ent, sai, de, ate, limiar, entL, saiL, confianca });
}

export interface Compartilhamento { provedor_id: string; enviar_memoria: number; enviar_documentos: number; enviar_historico: number }

/** Política de dados por projeto × provedor. Sem registro = padrão conservador (só pergunta e histórico da sessão). */
export function compartilhamento(db: Banco, projetoId: number, provedorId: string): Compartilhamento {
  return (db.prepare('SELECT * FROM compartilhamento WHERE projeto_id = ? AND provedor_id = ?').get(projetoId, provedorId) as Compartilhamento | undefined)
    ?? { provedor_id: provedorId, enviar_memoria: 0, enviar_documentos: 0, enviar_historico: 1 };
}

export function listarCompartilhamento(db: Banco, projetoId: number) {
  obterProjeto(db, projetoId);
  const provs = db.prepare('SELECT id, nome FROM provedor ORDER BY criado_em, id').all() as { id: string; nome: string }[];
  return provs.map((p) => ({ ...compartilhamento(db, projetoId, p.id), nome: p.nome }));
}

export function definirCompartilhamento(db: Banco, projetoId: number, lista: unknown) {
  obterProjeto(db, projetoId);
  if (!Array.isArray(lista)) throw invalido('Lista de compartilhamento inválida.');
  transacao(db, () => {
    for (const c of lista as any[]) {
      obterProvedor(db, String(c.provedor_id));
      db.prepare(`INSERT INTO compartilhamento VALUES (?, ?, ?, ?, ?) ON CONFLICT(projeto_id, provedor_id)
                  DO UPDATE SET enviar_memoria=excluded.enviar_memoria, enviar_documentos=excluded.enviar_documentos, enviar_historico=excluded.enviar_historico`)
        .run(projetoId, String(c.provedor_id), c.enviar_memoria ? 1 : 0, c.enviar_documentos ? 1 : 0, c.enviar_historico ? 1 : 0);
    }
    auditar(db, 'compartilhamento.alterado', `projeto:${projetoId}`, { lista });
  });
  return listarCompartilhamento(db, projetoId);
}
