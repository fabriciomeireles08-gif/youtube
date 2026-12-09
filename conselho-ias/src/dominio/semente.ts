import { agora, transacao, type Banco } from '../db.ts';

const CONSULTA = '2026-12-09';

const PROVEDORES = [
  { id: 'anthropic', nome: 'Anthropic (Claude)', tipo: 'anthropic', base_url: null, variavel: 'ANTHROPIC_API_KEY' },
  { id: 'openai', nome: 'OpenAI (GPT / Codex)', tipo: 'openai', base_url: null, variavel: 'OPENAI_API_KEY' },
  { id: 'xai', nome: 'xAI (Grok)', tipo: 'xai', base_url: 'https://api.x.ai/v1', variavel: 'XAI_API_KEY' },
  { id: 'gemini', nome: 'Google (Gemini)', tipo: 'gemini', base_url: null, variavel: 'GEMINI_API_KEY' },
];

/**
 * Preços de referência (USD por milhão de tokens), com fonte, data e grau de confiança. Conferir antes de autorizar uso real.
 * Prompt longo (OpenAI > 272 mil tokens de entrada; xAI >= 200 mil): a requisição inteira usa a tarifa longa.
 * `limiar` = "a partir de N tokens de entrada" (OpenAI ">272k" => 272001).
 */
interface PrecoSemente {
  prov: string; modelo: string; ent: number; sai: number; fonte: string;
  limiar?: number; entLonga?: number; saiLonga?: number;
}
const PRECOS: PrecoSemente[] = [
  { prov: 'anthropic', modelo: 'claude-opus-5-5', ent: 4, sai: 20, fonte: 'Tabela de modelos Anthropic (platform.claude.com/docs/en/models/opus-5-5/overview)' },
  { prov: 'anthropic', modelo: 'claude-sonnet-5-5', ent: 2, sai: 10, fonte: 'Tabela de modelos Anthropic (documentação oficial)' },
  { prov: 'anthropic', modelo: 'claude-haiku-5-5', ent: 0.1, sai: 0.5, fonte: 'Tabela de modelos Anthropic (documentação oficial)' },
  { prov: 'openai', modelo: 'gpt-6.2-sol', ent: 2, sai: 10, limiar: 272001, entLonga: 4, saiLonga: 15, fonte: 'developers.openai.com/api/docs/pricing; prompt >272k: US$4/15 (conferido via agregadores)' },
  { prov: 'openai', modelo: 'gpt-6.2-astra', ent: 8, sai: 40, limiar: 272001, entLonga: 16, saiLonga: 60, fonte: 'developers.openai.com/api/docs/pricing; prompt >272k: US$16/60 (conferido via agregadores)' },
  { prov: 'openai', modelo: 'gpt-5.3-codex', ent: 1.75, sai: 14, fonte: 'developers.openai.com/api/docs/pricing (tarifa única; fonte secundária indica aposentadoria em 01/04/2027)' },
  { prov: 'xai', modelo: 'grok-4.7', ent: 2, sai: 6, limiar: 200000, entLonga: 4, saiLonga: 12, fonte: 'x.ai/docs/developers/pricing (<200k: US$2/6; >=200k: US$4/12 para a requisição inteira)' },
  { prov: 'gemini', modelo: 'gemini-3.8-flash', ent: 0.75, sai: 3.75, fonte: 'ai.google.dev/gemini-api/docs/pricing (válido até 31/12/2026)' },
  { prov: 'gemini', modelo: 'gemini-4-argon', ent: 4, sai: 20, fonte: 'ai.google.dev/gemini-api/docs/pricing (a partir de 01/12/2026)' },
];

/** Mudanças de preço datadas. Marcadas como fonte SECUNDÁRIA/hipótese até conferência na página oficial. */
const PRECOS_FUTUROS = [
  {
    prov: 'gemini', modelo: 'gemini-3.8-flash', de: '2027-01-01', ent: 1.5, sai: 7.5, confianca: 'secundaria',
    fonte: 'FONTE SECUNDÁRIA (hourtick.com, bearly.ai, eesel.ai; 04–09/12/2026): dobra em 01/01/2027. Hipótese até conferir em ai.google.dev/gemini-api/docs/pricing',
    encerra: { ate: '2026-12-31' },
  },
];

const AGENTES = [
  {
    id: 'eva', nome: 'Eva', funcao: 'Coordenadora', provedor: 'anthropic', modelo: 'claude-opus-5-5', cor: '#7c3aed', coordenador: 1, ordem: 0,
    instrucoes: 'Você é Eva, coordenadora do Conselho. Distribui demandas, organiza a memória, sintetiza resultados e identifica consensos, divergências e lacunas de evidência. Seja imparcial: não favoreça nenhum agente e aponte quando faltar dado para decidir.',
  },
  {
    id: 'gpt', nome: 'GPT', funcao: 'Estratégia, análise de dados e processos', provedor: 'openai', modelo: 'gpt-6.2-sol', cor: '#10a37f', coordenador: 0, ordem: 1,
    instrucoes: 'Você atua como estrategista. Foque em estratégia, análise de dados, processos (Lean, TOC, PDCA) e indicadores. Estruture em: resumo, análise, riscos, alternativas, recomendação.',
  },
  {
    id: 'claude', nome: 'Claude', funcao: 'Revisão técnica, documentação, arquitetura e qualidade', provedor: 'anthropic', modelo: 'claude-opus-5-5', cor: '#d97706', coordenador: 0, ordem: 2,
    instrucoes: 'Você atua como revisor técnico. Foque em arquitetura, qualidade, documentação, conformidade (ISO 9001) e consistência. Aponte premissas frágeis e o que precisa de verificação.',
  },
  {
    id: 'grok', nome: 'Grok', funcao: 'Contraponto, pensamento crítico e investigação', provedor: 'xai', modelo: 'grok-4.7', cor: '#475569', coordenador: 0, ordem: 3,
    instrucoes: 'Você é o contraponto do Conselho. Questione premissas, procure o que pode dar errado, investigue hipóteses alternativas e diga claramente quando discorda.',
  },
  {
    id: 'codex', nome: 'Codex', funcao: 'Desenvolvimento, automações e validação de código', provedor: 'openai', modelo: 'gpt-5.3-codex', cor: '#2563eb', coordenador: 0, ordem: 4,
    instrucoes: 'Você é o especialista em desenvolvimento. Foque em automação, integrações (APIs, SQL, Power BI, Python), viabilidade técnica e validação de código. Proponha passos implementáveis.',
  },
  {
    id: 'gemini', nome: 'Gemini', funcao: 'Pesquisa ampla e síntese multimodal (opcional)', provedor: 'gemini', modelo: 'gemini-3.8-flash', cor: '#4285f4', coordenador: 0, ordem: 5, ativo: 0,
    instrucoes: 'Você contribui com pesquisa ampla, comparação de alternativas de mercado e leitura de documentos variados. Cite a origem das informações.',
  },
];

const PROJETOS = [
  ['Inventário', 'Inventário rotativo, acuracidade e ajustes'],
  ['Logística', 'Transporte, frota, armazenagem e indicadores'],
  ['Almoxarifado', 'Operação e sistema de almoxarifado'],
  ['Desenvolvimento', 'Sistemas, automações e integrações'],
  ['Pessoal', 'Assuntos pessoais e desenvolvimento profissional'],
];

/** Carga inicial idempotente: só insere o que ainda não existe. */
export function semear(db: Banco): void {
  const ag = agora();
  transacao(db, () => {
    for (const p of PROVEDORES) {
      db.prepare(`INSERT OR IGNORE INTO provedor (id, nome, tipo, base_url, variavel_chave, criado_em) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(p.id, p.nome, p.tipo, p.base_url, p.variavel, ag);
    }
    for (const x of PRECOS) {
      db.prepare(`INSERT OR IGNORE INTO modelo_preco (provedor_id, modelo, entrada_usd_mtok, saida_usd_mtok, limiar_entrada_tokens, entrada_longa_usd_mtok, saida_longa_usd_mtok, fonte, consultado_em)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(x.prov, x.modelo, x.ent, x.sai, x.limiar ?? null, x.entLonga ?? null, x.saiLonga ?? null, x.fonte, CONSULTA);
      // Bancos criados antes da tarifa de prompt longo: completa a linha de semente, sem sobrescrever o que o usuário definiu.
      if (x.limiar) {
        db.prepare(`UPDATE modelo_preco SET limiar_entrada_tokens = ?, entrada_longa_usd_mtok = ?, saida_longa_usd_mtok = ?
                    WHERE provedor_id = ? AND modelo = ? AND vigente_de = '2000-01-01' AND limiar_entrada_tokens IS NULL`)
          .run(x.limiar, x.entLonga ?? null, x.saiLonga ?? null, x.prov, x.modelo);
      }
    }
    for (const f of PRECOS_FUTUROS) {
      db.prepare(`UPDATE modelo_preco SET vigente_ate = ? WHERE provedor_id = ? AND modelo = ? AND vigente_de = '2000-01-01' AND vigente_ate IS NULL`)
        .run(f.encerra.ate, f.prov, f.modelo);
      db.prepare(`INSERT OR IGNORE INTO modelo_preco (provedor_id, modelo, vigente_de, entrada_usd_mtok, saida_usd_mtok, fonte, consultado_em, confianca)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(f.prov, f.modelo, f.de, f.ent, f.sai, f.fonte, CONSULTA, f.confianca);
    }
    for (const a of AGENTES) {
      db.prepare(`INSERT OR IGNORE INTO agente (id, nome, funcao, instrucoes, provedor_id, modelo, cor, coordenador, ativo, ordem, atualizado_em)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(a.id, a.nome, a.funcao, a.instrucoes, a.provedor, a.modelo, a.cor, a.coordenador, a.ativo ?? 1, a.ordem, ag);
    }
    const temProjeto = db.prepare('SELECT 1 FROM projeto LIMIT 1').get();
    if (!temProjeto) {
      for (const [nome, desc] of PROJETOS) {
        const r = db.prepare('INSERT INTO projeto (nome, descricao, criado_em) VALUES (?, ?, ?)').run(nome, desc, ag);
        db.prepare('INSERT INTO sala (projeto_id, nome, criado_em) VALUES (?, ?, ?)').run(r.lastInsertRowid, 'Geral', ag);
      }
    }
  });
}
