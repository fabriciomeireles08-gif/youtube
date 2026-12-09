import type { Configuracao } from '../config.ts';
import { agora, json, transacao, type Banco } from '../db.ts';
import { indexar } from '../dominio/busca.ts';
import { coordenador, listarAgentes, obterProvedor, type Agente } from '../dominio/configuracao.ts';
import { ErroNegocio, invalido, naoEncontrado, texto } from '../dominio/erros.ts';
import { bloqueioDePreco, conferirLimites, custo, estimarTokens, preco, type Preco } from '../dominio/orcamento.ts';
import { obterProjeto, obterSessao } from '../dominio/workspace.ts';
import { situacaoProvedor, type FabricaAdaptador, type Situacao } from '../provedores/registro.ts';
import { classificarErro, type MensagemModelo } from '../provedores/tipos.ts';
import { auditar } from '../seguranca/auditoria.ts';
import { erroSeguro } from '../seguranca/redacao.ts';
import {
  contextoDoProjeto, contextoVazio, interpretarSintese, mensagensResposta, mensagensRevisao, mensagensSintese, sinteseLocal, sistemaDoAgente,
  type SinteseEstruturada,
} from './contexto.ts';
import { anexarFontesDemo, respostaDemo, revisaoDemo, ROTULO_DEMO, sinteseDemo, transmitirDemo } from './demonstracao.ts';

export type Modo = 'individual' | 'comparacao' | 'conselho';
export interface Evento { seq: number; tipo: string; [k: string]: unknown }

interface Execucao {
  id: number; sessao_id: number; modo: Modo; pergunta: string; participantes: string; limite_rodadas: number; status: string;
}

interface MensagemReg {
  id: number; autor: string; agente_nome: string; etapa: string; rodada: number; origem: string; status: string; conteudo: string;
}

const TEMPO_MAXIMO_CHAMADA_MS = 5 * 60_000;

/** Chave de idempotência base de uma chamada: e{execução}:r{rodada}:{etapa}:{agente}. */
export function chaveBase(execucaoId: number, rodada: number, etapa: string, agenteId: string): string {
  return `e${execucaoId}:r${rodada}:${etapa}:${agenteId}`;
}

/** Lê @menções válidas do texto. */
export function extrairMencoes(textoPergunta: string, ids: string[]): string[] {
  const achados = [...textoPergunta.matchAll(/@([a-z][a-z0-9_]*)/gi)].map((m) => m[1].toLowerCase());
  return [...new Set(achados.filter((a) => ids.includes(a)))];
}

/**
 * Orquestrador multiagente.
 * Individual: 1 agente. Comparação: mesma pergunta em paralelo. Conselho: rodada 1 independente,
 * rodada 2+ revisão cruzada, síntese da coordenadora. Cada chamada tem chave de idempotência
 * (execução + rodada + etapa + agente): retomar nunca repete chamada já concluída (sem cobrança duplicada).
 */
export class Orquestrador {
  private ativas = new Map<number, { controle: AbortController; eventos: Evento[]; ouvintes: Set<(e: Evento) => void>; seq: number }>();
  private db: Banco;
  private cfg: Configuracao;
  private env: NodeJS.ProcessEnv;
  private fabrica: FabricaAdaptador;

  constructor(db: Banco, cfg: Configuracao, env: NodeJS.ProcessEnv, fabrica: FabricaAdaptador) {
    this.db = db; this.cfg = cfg; this.env = env; this.fabrica = fabrica;
  }

  /** Na partida do servidor: execuções que estavam rodando viram "interrompidas" (podem ser retomadas). */
  recuperarInterrompidas(): number {
    return transacao(this.db, () => {
      this.db.prepare(`UPDATE mensagem SET status = 'cancelada', erro = 'Servidor reiniciado durante a execução.', concluido_em = ?
                       WHERE status IN ('pendente','transmitindo')`).run(agora());
      return Number(this.db.prepare(`UPDATE execucao SET status = 'interrompida' WHERE status = 'executando'`).run().changes);
    });
  }

  // ---------- API pública ----------

  enviar(sessaoId: number, d: { texto?: unknown; modo?: unknown; excluir?: unknown; agente?: unknown; limite_rodadas?: unknown }): { execucaoId: number } {
    const sessao = obterSessao(this.db, sessaoId);
    const pergunta = texto(d.texto, 'a pergunta', 20_000);
    const modo = (d.modo ?? 'conselho') as Modo;
    if (!['individual', 'comparacao', 'conselho'].includes(modo)) throw invalido('Modo inválido.');
    const agentes = listarAgentes(this.db);
    const ativos = agentes.filter((a) => a.ativo);
    const excluir = Array.isArray(d.excluir) ? (d.excluir as unknown[]).map(String) : [];
    const mencoes = extrairMencoes(pergunta, ativos.map((a) => a.id));

    let participantes: string[];
    if (modo === 'individual') {
      const alvo = mencoes[0] ?? (typeof d.agente === 'string' ? d.agente : undefined);
      if (!alvo || !ativos.some((a) => a.id === alvo)) throw invalido('No modo Individual, escolha um agente ativo (ou use @agente).');
      participantes = [alvo];
    } else {
      participantes = mencoes.length
        ? mencoes
        : ativos.filter((a) => !a.coordenador).map((a) => a.id);
      participantes = participantes.filter((p) => !excluir.includes(p));
      if (participantes.length === 0) throw invalido('Nenhum participante selecionado.');
    }
    const limite = Math.min(5, Math.max(1, Number(d.limite_rodadas ?? sessao.limite_rodadas) || 2));

    const execucaoId = transacao(this.db, () => {
      const ag = agora();
      const r = this.db.prepare(`INSERT INTO execucao (sessao_id, modo, pergunta, participantes, limite_rodadas, status, iniciado_em)
                                 VALUES (?, ?, ?, ?, ?, 'executando', ?)`).run(sessaoId, modo, pergunta, JSON.stringify(participantes), limite, ag);
      const id = Number(r.lastInsertRowid);
      const m = this.db.prepare(`INSERT INTO mensagem (sessao_id, execucao_id, etapa, autor, origem, status, conteudo, criado_em, concluido_em)
                                 VALUES (?, ?, 'pergunta', 'usuario', 'usuario', 'concluida', ?, ?, ?)`).run(sessaoId, id, pergunta, ag, ag);
      indexar(this.db, 'mensagem', Number(m.lastInsertRowid), sessao.projeto_id, `Pergunta (sessão ${sessao.titulo})`, pergunta);
      this.db.prepare('UPDATE sessao SET atualizado_em = ? WHERE id = ?').run(ag, sessaoId);
      return id;
    });
    auditar(this.db, 'execucao.iniciada', `execucao:${execucaoId}`, { modo, participantes, limite });
    this.disparar(execucaoId, (sinal) => this.pipeline(execucaoId, sinal));
    return { execucaoId };
  }

  cancelar(execucaoId: number): boolean {
    const a = this.ativas.get(execucaoId);
    if (!a) return false;
    a.controle.abort();
    auditar(this.db, 'execucao.cancelada', `execucao:${execucaoId}`);
    return true;
  }

  /** Retoma execução interrompida/cancelada/com erro: só refaz o que não foi concluído. */
  retomar(execucaoId: number): void {
    const ex = this.execucao(execucaoId);
    if (this.ativas.has(execucaoId)) throw new ErroNegocio(409, 'A execução já está em andamento.');
    if (ex.status === 'concluida') throw invalido('A execução já foi concluída. Use "Solicitar revisão" para mais uma rodada.');
    this.db.prepare(`UPDATE execucao SET status = 'executando', erro = NULL, concluido_em = NULL WHERE id = ?`).run(execucaoId);
    auditar(this.db, 'execucao.retomada', `execucao:${execucaoId}`);
    this.disparar(execucaoId, (sinal) => this.pipeline(execucaoId, sinal));
  }

  /** Mais uma rodada de revisão cruzada + nova síntese, respeitando o limite de rodadas. */
  revisar(execucaoId: number): void {
    const ex = this.execucao(execucaoId);
    if (ex.modo !== 'conselho') throw invalido('Revisão cruzada existe apenas no modo Conselho.');
    if (this.ativas.has(execucaoId)) throw new ErroNegocio(409, 'A execução já está em andamento.');
    const ultima = (this.db.prepare(`SELECT MAX(rodada) AS r FROM mensagem WHERE execucao_id = ? AND etapa IN ('resposta','revisao')`).get(execucaoId) as { r: number | null }).r ?? 0;
    const proxima = ultima + 1;
    if (proxima > ex.limite_rodadas) throw invalido(`Limite de ${ex.limite_rodadas} rodada(s) atingido. Aumente o limite da sessão para revisar de novo.`);
    this.db.prepare(`UPDATE execucao SET status = 'executando', concluido_em = NULL WHERE id = ?`).run(execucaoId);
    auditar(this.db, 'execucao.revisao_solicitada', `execucao:${execucaoId}`, { rodada: proxima });
    this.disparar(execucaoId, async (sinal) => {
      const ok = await this.rodada(this.execucao(execucaoId), proxima, 'revisao', sinal);
      if (!sinal.aborted) await this.sintetizar(this.execucao(execucaoId), proxima, sinal, ok);
    });
  }

  emAndamento(execucaoId: number): boolean {
    return this.ativas.has(execucaoId);
  }

  /** Assina eventos (recebe os já emitidos + os próximos). Retorna função para cancelar a assinatura. */
  assinar(execucaoId: number, ouvinte: (e: Evento) => void): (() => void) | null {
    const a = this.ativas.get(execucaoId);
    if (!a) return null;
    for (const e of a.eventos) ouvinte(e);
    a.ouvintes.add(ouvinte);
    return () => a.ouvintes.delete(ouvinte);
  }

  /** Promessa que resolve quando a execução termina (usada em testes). */
  aguardar(execucaoId: number): Promise<void> {
    return new Promise((resolve) => {
      if (!this.ativas.has(execucaoId)) return resolve();
      const des = this.assinar(execucaoId, (e) => { if (e.tipo === 'fim') { des?.(); resolve(); } });
    });
  }

  // ---------- internos ----------

  private execucao(id: number): Execucao {
    const ex = this.db.prepare('SELECT * FROM execucao WHERE id = ?').get(id) as Execucao | undefined;
    if (!ex) throw naoEncontrado('Execução');
    return ex;
  }

  private emitir(execucaoId: number, tipo: string, dados: Record<string, unknown> = {}) {
    const a = this.ativas.get(execucaoId);
    if (!a) return;
    const e: Evento = { seq: ++a.seq, tipo, ...dados };
    if (tipo !== 'delta') a.eventos.push(e); // deltas não ficam no buffer: quem assina depois lê o conteúdo acumulado do banco
    for (const o of a.ouvintes) o(e);
  }

  private disparar(execucaoId: number, fn: (sinal: AbortSignal) => Promise<void>) {
    const controle = new AbortController();
    this.ativas.set(execucaoId, { controle, eventos: [], ouvintes: new Set(), seq: 0 });
    this.emitir(execucaoId, 'execucao', { status: 'executando' });
    (async () => {
      let status = 'concluida';
      let erro: string | null = null;
      try {
        await fn(controle.signal);
        if (controle.signal.aborted) status = 'cancelada';
      } catch (e) {
        status = controle.signal.aborted ? 'cancelada' : 'erro';
        erro = erroSeguro(e);
      }
      this.db.prepare('UPDATE execucao SET status = ?, erro = ?, concluido_em = ? WHERE id = ?').run(status, erro, agora(), execucaoId);
      this.emitir(execucaoId, 'fim', { status, erro });
      this.ativas.delete(execucaoId);
    })();
  }

  private async pipeline(execucaoId: number, sinal: AbortSignal) {
    const ex = this.execucao(execucaoId);
    const ok1 = await this.rodada(ex, 1, 'resposta', sinal);
    if (sinal.aborted || ex.modo !== 'conselho') return;
    let ok = ok1;
    if (ex.limite_rodadas >= 2 && ok1 >= 2) ok = await this.rodada(ex, 2, 'revisao', sinal);
    if (sinal.aborted) return;
    await this.sintetizar(ex, ex.limite_rodadas >= 2 && ok1 >= 2 ? 2 : 1, sinal, ok);
  }

  private agentesDa(ex: Execucao): Agente[] {
    const ids = json<string[]>(ex.participantes, []);
    const todos = listarAgentes(this.db);
    return ids.map((id) => todos.find((a) => a.id === id)).filter((a): a is Agente => !!a);
  }

  private situacao(agente: Agente): Situacao {
    return situacaoProvedor(obterProvedor(this.db, agente.provedor_id), this.cfg, this.env, this.fabrica);
  }

  /** Conteúdos concluídos de uma etapa/rodada, por agente. */
  private concluidas(execucaoId: number, rodada: number, etapa: string): MensagemReg[] {
    return this.db.prepare(`SELECT * FROM mensagem WHERE execucao_id = ? AND rodada = ? AND etapa = ? AND status = 'concluida' ORDER BY id`)
      .all(execucaoId, rodada, etapa) as unknown as MensagemReg[];
  }

  /** Executa uma rodada em paralelo. Falha de um agente não interrompe os demais. Retorna quantos concluíram. */
  private async rodada(ex: Execucao, rodada: number, etapa: 'resposta' | 'revisao', sinal: AbortSignal): Promise<number> {
    const agentes = this.agentesDa(ex);
    this.emitir(ex.id, 'etapa', { rodada, etapa });
    const anteriores = etapa === 'revisao' ? this.ultimaPosicaoDeCada(ex.id, rodada - 1) : new Map<string, MensagemReg>();
    const participantes = etapa === 'revisao' ? agentes.filter((a) => anteriores.has(a.id)) : agentes;
    const resultados = await Promise.allSettled(participantes.map((agente) => {
      const situacao = this.situacao(agente);
      const construir = (ctx: ReturnType<typeof contextoDoProjeto>): MensagemModelo[] => {
        if (etapa === 'resposta') return mensagensResposta(ctx, ex.pergunta);
        const propria = anteriores.get(agente.id)!;
        // Agente conectado só revisa respostas REAIS: conteúdo de demonstração nunca entra numa análise real.
        const outras = [...anteriores.values()].filter((m) => m.autor !== agente.id && (situacao.modo !== 'real' || m.origem === 'real'))
          .map((m) => ({ nome: m.agente_nome, texto: m.conteudo }));
        return mensagensRevisao(ctx, ex.pergunta, propria.conteudo, outras);
      };
      const demo = () => etapa === 'resposta'
        ? respostaDemo(agente.id, agente.nome, ex.pergunta)
        : revisaoDemo(agente.id, agente.nome, [...anteriores.values()].filter((m) => m.autor !== agente.id).map((m) => ({ nome: m.agente_nome, agenteId: m.autor })));
      return this.chamar(ex, agente, situacao, rodada, etapa, construir, demo, sinal);
    }));
    return resultados.filter((r) => r.status === 'fulfilled' && r.value).length;
  }

  /** Para cada agente, a última mensagem concluída até a rodada indicada (resposta ou revisão). */
  private ultimaPosicaoDeCada(execucaoId: number, ateRodada: number): Map<string, MensagemReg> {
    const ms = this.db.prepare(`SELECT * FROM mensagem WHERE execucao_id = ? AND rodada <= ? AND etapa IN ('resposta','revisao') AND status = 'concluida' ORDER BY rodada, id`)
      .all(execucaoId, ateRodada) as unknown as MensagemReg[];
    const mapa = new Map<string, MensagemReg>();
    for (const m of ms) mapa.set(m.autor, m);
    return mapa;
  }

  /**
   * Uma chamada de agente, com idempotência, limites de gasto, streaming e registro.
   * Retorna o conteúdo concluído ou null (erro, bloqueio, indisponível, cancelado).
   */
  private async chamar(
    ex: Execucao, agente: Agente, situacao: Situacao, rodada: number, etapa: 'resposta' | 'revisao' | 'sintese',
    construir: (ctx: ReturnType<typeof contextoDoProjeto>) => MensagemModelo[], demo: () => string, sinal: AbortSignal,
  ): Promise<MensagemReg | null> {
    const base = chaveBase(ex.id, rodada, etapa, agente.id);
    // Comparação EXATA (sem LIKE): a chave é `base` ou `base#N` (novas tentativas após erro). Um agente nunca casa com outro.
    const pronta = this.db.prepare(`SELECT * FROM mensagem WHERE execucao_id = ? AND status = 'concluida'
                                    AND (chave_idempotencia = ? OR substr(chave_idempotencia, 1, ?) = ?)`)
      .get(ex.id, base, base.length + 1, `${base}#`) as MensagemReg | undefined;
    if (pronta) return pronta; // já concluída antes: não chama (nem cobra) de novo
    const tentativas = (this.db.prepare(`SELECT COUNT(*) AS n FROM mensagem WHERE execucao_id = ?
                                         AND (chave_idempotencia = ? OR substr(chave_idempotencia, 1, ?) = ?)`)
      .get(ex.id, base, base.length + 1, `${base}#`) as { n: number }).n;
    const chave = tentativas === 0 ? base : `${base}#${tentativas + 1}`;

    const sessao = obterSessao(this.db, ex.sessao_id);
    const projeto = obterProjeto(this.db, sessao.projeto_id);
    const inserir = (origem: string, status: string, extra: { erro?: string; conteudo?: string; estimado?: number | null } = {}) => {
      const r = this.db.prepare(`INSERT INTO mensagem (sessao_id, execucao_id, rodada, etapa, autor, agente_nome, provedor_id, modelo, origem, status, conteudo, erro,
                                 custo_estimado_usd, chave_idempotencia, criado_em, concluido_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(ex.sessao_id, ex.id, rodada, etapa, agente.id, agente.nome, agente.provedor_id, agente.modelo, origem, status, extra.conteudo ?? '',
          extra.erro ?? null, extra.estimado ?? null, chave, agora(), status === 'transmitindo' ? null : agora());
      return Number(r.lastInsertRowid);
    };
    const anunciar = (id: number) => this.emitir(ex.id, 'mensagem', { mensagem: this.db.prepare('SELECT * FROM mensagem WHERE id = ?').get(id) });

    if (situacao.modo === 'indisponivel') {
      anunciar(inserir('local', 'indisponivel', { erro: situacao.motivo }));
      return null;
    }

    const real = situacao.modo === 'real';
    const ctx = real || situacao.modo === 'demonstracao'
      ? contextoDoProjeto(this.db, { projetoId: projeto.id, sessaoId: ex.sessao_id, execucaoId: ex.id, provedorId: agente.provedor_id, pergunta: ex.pergunta, politicaInjecao: this.cfg.politicaInjecao })
      : contextoVazio();
    const sistema = sistemaDoAgente(agente, projeto.nome);
    const mensagens = real ? construir(ctx) : [];

    let estimado: number | null = null;
    let precoUsado: Preco | undefined; // preço vigente fixado no início da chamada (também usado no custo real)
    if (real) {
      const p = preco(this.db, agente.provedor_id, agente.modelo);
      precoUsado = p;
      if (!p) {
        anunciar(inserir('real', 'bloqueada', { erro: `Preço vigente do modelo ${agente.modelo} não cadastrado: cadastre-o em Integrações antes do uso real (necessário para controlar gastos).` }));
        return null;
      }
      const entrada = estimarTokens(sistema + mensagens.map((m) => m.texto).join('\n'));
      const bloqueioPreco = bloqueioDePreco(p, entrada);
      if (bloqueioPreco) {
        anunciar(inserir('real', 'bloqueada', { erro: bloqueioPreco, estimado: 0 }));
        return null;
      }
      estimado = custo(p, entrada, agente.max_tokens_saida);
      const bloqueio = conferirLimites(this.db, this.cfg, { sessaoId: ex.sessao_id, projetoId: projeto.id, provedorId: agente.provedor_id, estimativa: estimado });
      if (bloqueio) {
        anunciar(inserir('real', 'bloqueada', { erro: bloqueio, estimado: 0 }));
        return null;
      }
    }

    const id = inserir(real ? 'real' : 'demonstracao', 'transmitindo', { estimado });
    anunciar(id);
    if (real) auditar(this.db, 'chamada.real', `mensagem:${id}`, { agente: agente.id, provedor: agente.provedor_id, modelo: agente.modelo, estimado, contexto: ctx.enviados });

    const inicio = Date.now();
    let acumulado = '';
    let ultimaGravacao = Date.now();
    const aoTexto = (delta: string) => {
      acumulado += delta;
      this.emitir(ex.id, 'delta', { mensagemId: id, delta });
      if (Date.now() - ultimaGravacao > 1000) {
        this.db.prepare(`UPDATE mensagem SET conteudo = ? WHERE id = ? AND status = 'transmitindo'`).run(acumulado, id);
        ultimaGravacao = Date.now();
      }
    };
    const sinalChamada = AbortSignal.any([sinal, AbortSignal.timeout(TEMPO_MAXIMO_CHAMADA_MS)]);
    try {
      let tokensEntrada: number | null = null, tokensSaida: number | null = null, custoReal: number | null = null, aviso: string | undefined;
      if (real) {
        const r = await situacao.adaptador.gerar({ modelo: agente.modelo, sistema, mensagens, maxTokensSaida: agente.max_tokens_saida, sinal: sinalChamada, aoTexto });
        acumulado = r.texto || acumulado;
        tokensEntrada = r.tokensEntrada ?? null;
        tokensSaida = r.tokensSaida ?? null;
        aviso = r.aviso;
        if (precoUsado && tokensEntrada !== null && tokensSaida !== null) {
          const c = custo(precoUsado, tokensEntrada, tokensSaida);
          custoReal = Number.isFinite(c) ? c : null; // sem tarifa para o tamanho real: fica a estimativa (nunca subestima)
        }
      } else {
        const base = demo();
        await transmitirDemo(etapa === 'resposta' ? anexarFontesDemo(base, ctx.trechos) : base, this.cfg.atrasoDemonstracaoMs, sinalChamada, aoTexto);
      }
      this.db.prepare(`UPDATE mensagem SET conteudo = ?, status = 'concluida', erro = ?, tokens_entrada = ?, tokens_saida = ?, custo_usd = ?, duracao_ms = ?, concluido_em = ? WHERE id = ?`)
        .run(acumulado, aviso ?? null, tokensEntrada, tokensSaida, custoReal, Date.now() - inicio, agora(), id);
      indexar(this.db, 'mensagem', id, projeto.id, `${agente.nome} (${etapa})`, acumulado);
    } catch (e) {
      const erro = classificarErro(e, sinal);
      const status = erro.tipo === 'cancelado' ? 'cancelada' : 'erro';
      this.db.prepare(`UPDATE mensagem SET conteudo = ?, status = ?, erro = ?, duracao_ms = ?, concluido_em = ? WHERE id = ?`)
        .run(acumulado, status, erroSeguro(erro.message), Date.now() - inicio, agora(), id);
    }
    const final = this.db.prepare('SELECT * FROM mensagem WHERE id = ?').get(id) as unknown as MensagemReg;
    this.emitir(ex.id, 'mensagem_fim', { mensagem: final });
    return final.status === 'concluida' ? final : null;
  }

  /** Síntese pela coordenadora. Real só com conteúdo real; demonstração rotulada; sem IA = síntese local. */
  private async sintetizar(ex: Execucao, rodada: number, sinal: AbortSignal, _ok: number) {
    const eva = coordenador(this.db);
    this.emitir(ex.id, 'etapa', { rodada, etapa: 'sintese' });
    const posicoes = [...this.ultimaPosicaoDeCada(ex.id, rodada).values()];
    const todas = this.db.prepare(`SELECT * FROM mensagem WHERE execucao_id = ? AND etapa IN ('resposta','revisao') AND status = 'concluida' ORDER BY rodada, id`)
      .all(ex.id) as unknown as MensagemReg[];
    const falhas = this.db.prepare(`SELECT agente_nome, status, erro FROM mensagem WHERE execucao_id = ? AND etapa IN ('resposta','revisao') AND status != 'concluida' AND rodada = 1`)
      .all(ex.id) as { agente_nome: string; status: string; erro: string }[];

    let estrutura: SinteseEstruturada;
    let origem: 'real' | 'demonstracao' | 'local';
    let mensagemId: number | null = null;
    const situacao = eva ? this.situacao(eva) : ({ modo: 'indisponivel', motivo: 'Nenhuma coordenadora configurada.' } as Situacao);
    const reais = todas.filter((m) => m.origem === 'real');

    if (situacao.modo === 'real' && eva && reais.length > 0) {
      const excluidas = [
        ...todas.filter((m) => m.origem !== 'real').map((m) => `${m.agente_nome} (demonstração, ignorada)`),
        ...falhas.map((f) => `${f.agente_nome} (${f.status})`),
      ];
      const msg = await this.chamar(ex, eva, situacao, rodada, 'sintese',
        (ctx) => mensagensSintese(ctx, ex.pergunta, reais.map((m) => ({ nome: m.agente_nome, etapa: m.etapa, rodada: m.rodada, texto: m.conteudo })), excluidas),
        () => '', sinal);
      if (!msg) {
        if (sinal.aborted) return;
        estrutura = sinteseLocal(posicoes, 'a coordenadora falhou nesta chamada.');
        origem = 'local';
      } else {
        estrutura = interpretarSintese(msg.conteudo);
        origem = 'real';
        mensagemId = msg.id;
      }
    } else if (situacao.modo === 'demonstracao' && eva) {
      const d = sinteseDemo(posicoes.map((m) => ({ nome: m.agente_nome, agenteId: m.autor })));
      const msg = await this.chamar(ex, eva, situacao, rodada, 'sintese', () => [], () => d.sintese, sinal);
      if (!msg) return;
      estrutura = d;
      origem = 'demonstracao';
      mensagemId = msg.id;
    } else {
      const motivo = situacao.modo === 'real' ? 'não há respostas de modelos conectados para sintetizar.' : (situacao as { motivo: string }).motivo;
      estrutura = sinteseLocal(posicoes, motivo);
      origem = 'local';
    }
    if (sinal.aborted) return;

    const r = this.db.prepare(`INSERT INTO sintese (execucao_id, rodada, sessao_id, mensagem_id, origem, consensos, divergencias, evidencias, riscos, recomendacao, texto, criado_em)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ex.id, rodada, ex.sessao_id, mensagemId, origem, JSON.stringify(estrutura.consensos), JSON.stringify(estrutura.divergencias),
        JSON.stringify(estrutura.evidencias), JSON.stringify(estrutura.riscos), estrutura.recomendacao,
        (estrutura.aviso ? `> ${estrutura.aviso}\n\n` : '') + (origem === 'demonstracao' && !estrutura.sintese.startsWith(ROTULO_DEMO) ? `${ROTULO_DEMO}\n\n` : '') + estrutura.sintese, agora());
    this.emitir(ex.id, 'sintese', { sintese: this.db.prepare('SELECT * FROM sintese WHERE id = ?').get(r.lastInsertRowid) });
  }
}
