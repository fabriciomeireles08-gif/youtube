import type { PoliticaInjecao } from '../config.ts';
import { json, type Banco } from '../db.ts';
import { buscarTrechos } from '../dominio/busca.ts';
import { compartilhamento, type Agente } from '../dominio/configuracao.ts';
import { garantirTrechosDoProjeto } from '../dominio/trechos.ts';
import { blocoNaoConfiavel, REGRA_SEGURANCA } from '../seguranca/injecao.ts';
import { auditar } from '../seguranca/auditoria.ts';
import type { MensagemModelo } from '../provedores/tipos.ts';

const LIMITE_MEMORIA = 12_000;
export const LIMITE_DOCUMENTOS = 16_000;
const LIMITE_HISTORICO = 8_000;

export interface TrechoEnviado { documentoId: number; nome: string; ordem: number; texto: string }

export function sistemaDoAgente(agente: Agente, projetoNome: string): string {
  return [
    REGRA_SEGURANCA, '',
    `Você é ${agente.nome}, um agente configurado no workspace privado "Conselho de IAs" (via API), com a função: ${agente.funcao}.`,
    'Você não tem acesso às conversas, memórias ou ferramentas da assinatura do usuário na plataforma original; use somente o contexto fornecido aqui.',
    agente.instrucoes, '',
    `Projeto atual: ${projetoNome}. Responda em português do Brasil, de forma objetiva e estruturada.`,
  ].join('\n');
}

export interface PacoteContexto {
  blocos: string[];
  trechos: TrechoEnviado[];
  enviados: { memorias: number; documentos: number; historico: boolean; trechos: number };
}

export function contextoVazio(): PacoteContexto {
  return { blocos: [], trechos: [], enviados: { memorias: 0, documentos: 0, historico: false, trechos: 0 } };
}

/**
 * Monta o contexto do projeto respeitando a política de compartilhamento do provedor.
 * Nunca mistura projetos: toda consulta é filtrada por projeto_id.
 */
export function contextoDoProjeto(db: Banco, a: { projetoId: number; sessaoId: number; execucaoId: number; provedorId: string; pergunta: string; politicaInjecao?: PoliticaInjecao }): PacoteContexto {
  const pol = compartilhamento(db, a.projetoId, a.provedorId);
  const politica = a.politicaInjecao ?? 'bloquear';
  const blocos: string[] = [];
  const trechos: TrechoEnviado[] = [];
  const enviados = { memorias: 0, documentos: 0, historico: false, trechos: 0 };
  const documentosIncluidos = new Set<number>();

  if (pol.enviar_memoria) {
    const mems = db.prepare(`SELECT tipo, conteudo, fonte, data_referencia FROM memoria WHERE projeto_id = ? AND excluida = 0
                             ORDER BY CASE tipo WHEN 'regra' THEN 0 WHEN 'decisao' THEN 1 WHEN 'fato' THEN 2 ELSE 3 END, atualizado_em DESC`)
      .all(a.projetoId) as any[];
    let total = 0;
    const linhas: string[] = [];
    for (const m of mems) {
      const l = `- [${m.tipo}] ${m.conteudo}${m.fonte ? ` (fonte: ${m.fonte})` : ''}${m.data_referencia ? ` [${m.data_referencia}]` : ''}`;
      if (total + l.length > LIMITE_MEMORIA) break;
      linhas.push(l); total += l.length; enviados.memorias++;
    }
    if (linhas.length) blocos.push(blocoNaoConfiavel('memória do projeto', linhas.join('\n')));
  }

  if (pol.enviar_documentos) {
    garantirTrechosDoProjeto(db, a.projetoId);
    const achados = buscarTrechos(db, a.projetoId, a.pergunta, 12);
    let total = 0;
    const bloqueados = new Set<number>();
    for (const r of achados) {
      if (total >= LIMITE_DOCUMENTOS) break;
      const restante = LIMITE_DOCUMENTOS - total;
      if (restante < 80 && total > 0) break;
      const t = db.prepare(`SELECT t.id, t.ordem, t.texto, t.documento_id, d.nome, d.alertas, d.excluido
                            FROM documento_trecho t JOIN documento d ON d.id = t.documento_id
                            WHERE t.id = ? AND t.projeto_id = ? AND d.projeto_id = ?`).get(r.ref_id, a.projetoId, a.projetoId) as
        { id: number; ordem: number; texto: string; documento_id: number; nome: string; alertas: string; excluido: number } | undefined;
      if (!t || t.excluido) continue;
      const alertas = json<string[]>(t.alertas, []);
      if (alertas.length > 0 && politica === 'bloquear') {
        if (!bloqueados.has(t.documento_id)) {
          bloqueados.add(t.documento_id);
          const alvo = `documento:${t.documento_id}`;
          const recente = db.prepare(`SELECT detalhe FROM auditoria WHERE acao = 'documento.injecao_bloqueada' AND alvo = ? ORDER BY id DESC LIMIT 8`).all(alvo) as { detalhe: string }[];
          const marca = `"execucaoId":${a.execucaoId}`;
          if (!recente.some((x) => x.detalhe.includes(marca))) {
            auditar(db, 'documento.injecao_bloqueada', alvo, { projetoId: a.projetoId, nome: t.nome, motivos: alertas, politicaInjecao: politica, momento: 'contexto', execucaoId: a.execucaoId });
          }
        }
        continue;
      }
      const pedaco = t.texto.slice(0, restante);
      if (!pedaco) continue;
      const aviso = alertas.length ? '; alerta de prompt injection' : '';
      blocos.push(blocoNaoConfiavel(`documento: ${t.nome} (trecho ${t.ordem}${aviso})`, pedaco));
      trechos.push({ documentoId: t.documento_id, nome: t.nome, ordem: t.ordem, texto: pedaco });
      documentosIncluidos.add(t.documento_id);
      total += pedaco.length;
    }
    enviados.documentos = documentosIncluidos.size;
    enviados.trechos = trechos.length;
  }

  if (pol.enviar_historico) {
    const ant = db.prepare(`SELECT e.pergunta, (SELECT texto FROM sintese s WHERE s.execucao_id = e.id AND s.origem = 'real' ORDER BY s.id DESC LIMIT 1) AS sintese
                            FROM execucao e WHERE e.sessao_id = ? AND e.id < ? ORDER BY e.id DESC LIMIT 4`).all(a.sessaoId, a.execucaoId) as any[];
    const linhas = ant.reverse().map((x) => `Pergunta anterior: ${x.pergunta}${x.sintese ? `\nSíntese registrada: ${x.sintese}` : ''}`);
    const texto = linhas.join('\n\n').slice(-LIMITE_HISTORICO);
    if (texto) { blocos.push(blocoNaoConfiavel('histórico desta sessão', texto)); enviados.historico = true; }
  }
  return { blocos, trechos, enviados };
}

export function mensagensResposta(ctx: PacoteContexto, pergunta: string): MensagemModelo[] {
  const partes = [...ctx.blocos, `Pergunta do usuário:\n${pergunta}`];
  return [{ papel: 'usuario', texto: partes.join('\n\n') }];
}

export function mensagensRevisao(ctx: PacoteContexto, pergunta: string, propria: string, outras: { nome: string; texto: string }[]): MensagemModelo[] {
  const partes = [
    ...ctx.blocos,
    `Pergunta original do usuário:\n${pergunta}`,
    blocoNaoConfiavel('sua resposta na rodada anterior', propria),
    ...outras.map((o) => blocoNaoConfiavel(`resposta de ${o.nome}`, o.texto)),
    [
      'Faça a REVISÃO CRUZADA das respostas dos outros agentes, nesta estrutura:',
      '1. Concordâncias (com quem e em quê).',
      '2. Discordâncias, com justificativa.',
      '3. Erros, lacunas ou premissas frágeis encontradas.',
      '4. Evidências que sustentam ou derrubam as afirmações (diferencie fato, hipótese e opinião).',
      '5. Sua posição final revisada: mantém ou ajusta? Por quê?',
    ].join('\n'),
  ];
  return [{ papel: 'usuario', texto: partes.join('\n\n') }];
}

export const FORMATO_SINTESE = `Responda SOMENTE com um bloco \`\`\`json contendo:
{
  "consensos": ["..."],
  "divergencias": [{"tema": "...", "posicoes": [{"agente": "...", "posicao": "..."}], "avaliacao": "qual posição tem mais evidência e por quê"}],
  "evidencias": [{"afirmacao": "...", "agente": "...", "tipo": "fato|hipotese|opiniao", "verificar": true}],
  "riscos": ["..."],
  "recomendacao": "recomendação final objetiva",
  "sintese": "texto em markdown com a síntese fundamentada"
}`;

export function mensagensSintese(ctx: PacoteContexto, pergunta: string, respostas: { nome: string; etapa: string; rodada: number; texto: string }[], excluidas: string[]): MensagemModelo[] {
  const partes = [
    ...ctx.blocos,
    `Pergunta do usuário:\n${pergunta}`,
    ...respostas.map((r) => blocoNaoConfiavel(`${r.etapa === 'revisao' ? 'revisão' : 'resposta'} de ${r.nome} (rodada ${r.rodada})`, r.texto)),
    excluidas.length ? `Observação: não participaram ou foram excluídos desta síntese: ${excluidas.join('; ')}.` : '',
    'Como coordenadora, sintetize: consensos, divergências (com a posição de cada agente), evidências e o que precisa ser verificado, riscos e a recomendação final. Não invente consenso onde não houver.',
    FORMATO_SINTESE,
  ].filter(Boolean);
  return [{ papel: 'usuario', texto: partes.join('\n\n') }];
}

export interface SinteseEstruturada {
  consensos: string[];
  divergencias: { tema: string; posicoes: { agente: string; posicao: string }[]; avaliacao?: string }[];
  evidencias: { afirmacao: string; agente?: string; tipo?: string; verificar?: boolean }[];
  riscos: string[];
  recomendacao: string;
  sintese: string;
  aviso?: string;
}

const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** Interpreta a saída da coordenadora. Se não vier JSON válido, guarda o texto bruto e avisa. */
export function interpretarSintese(bruto: string): SinteseEstruturada {
  const bloco = bruto.match(/```json\s*([\s\S]*?)```/i)?.[1] ?? bruto.slice(bruto.indexOf('{'), bruto.lastIndexOf('}') + 1);
  try {
    const o = JSON.parse(bloco);
    return {
      consensos: lista(o.consensos).map(String),
      divergencias: lista(o.divergencias).map((d: any) => ({
        tema: String(d?.tema ?? ''), avaliacao: d?.avaliacao ? String(d.avaliacao) : undefined,
        posicoes: lista(d?.posicoes).map((p: any) => ({ agente: String(p?.agente ?? ''), posicao: String(p?.posicao ?? '') })),
      })),
      evidencias: lista(o.evidencias).map((e: any) => ({ afirmacao: String(e?.afirmacao ?? ''), agente: e?.agente ? String(e.agente) : undefined, tipo: e?.tipo ? String(e.tipo) : undefined, verificar: !!e?.verificar })),
      riscos: lista(o.riscos).map(String),
      recomendacao: String(o.recomendacao ?? ''),
      sintese: String(o.sintese ?? ''),
    };
  } catch {
    return { consensos: [], divergencias: [], evidencias: [], riscos: [], recomendacao: '', sintese: bruto, aviso: 'A coordenadora não devolveu o formato estruturado; exibindo o texto integral.' };
  }
}

/** Síntese sem IA (quando a coordenadora está indisponível): só organiza o que existe, sem concluir nada. */
export function sinteseLocal(respostas: { nome: string; texto: string; origem: string }[], motivo: string): SinteseEstruturada {
  return {
    consensos: [], divergencias: [], evidencias: [], riscos: ['Consensos e divergências não avaliados: síntese feita sem IA.'],
    recomendacao: 'Leia as respostas individuais. Para uma síntese fundamentada, conecte o provedor da coordenadora.',
    sintese: [`**Síntese automática sem IA** — ${motivo}`, '', ...respostas.map((r) => `- **${r.nome}** (${r.origem === 'real' ? 'modelo conectado' : 'demonstração'}): ${r.texto.replace(/\s+/g, ' ').slice(0, 220)}…`)].join('\n'),
  };
}
