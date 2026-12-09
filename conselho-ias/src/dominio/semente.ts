import { agora, transacao, type Banco } from '../db.ts';

const CONSULTA = '2026-12-09';

const PROVEDORES = [
  { id: 'anthropic', nome: 'Anthropic (Claude)', tipo: 'anthropic', base_url: null, variavel: 'ANTHROPIC_API_KEY' },
  { id: 'openai', nome: 'OpenAI (GPT / Codex)', tipo: 'openai', base_url: null, variavel: 'OPENAI_API_KEY' },
  { id: 'xai', nome: 'xAI (Grok)', tipo: 'xai', base_url: 'https://api.x.ai/v1', variavel: 'XAI_API_KEY' },
  { id: 'gemini', nome: 'Google (Gemini)', tipo: 'gemini', base_url: null, variavel: 'GEMINI_API_KEY' },
];

/** Preços de referência (USD por milhão de tokens), com fonte e data. Conferir antes de autorizar uso real. */
const PRECOS = [
  ['anthropic', 'claude-opus-5-5', 4, 20, 'Tabela de modelos Anthropic (documentação oficial)'],
  ['anthropic', 'claude-sonnet-5-5', 2, 10, 'Tabela de modelos Anthropic (documentação oficial)'],
  ['anthropic', 'claude-haiku-5-5', 0.1, 0.5, 'Tabela de modelos Anthropic (documentação oficial)'],
  ['openai', 'gpt-6.2-sol', 2, 10, 'developers.openai.com/api/docs/pricing'],
  ['openai', 'gpt-6.2-astra', 8, 40, 'developers.openai.com/api/docs/pricing'],
  ['openai', 'gpt-5.3-codex', 1.75, 14, 'developers.openai.com/api/docs/pricing'],
  ['xai', 'grok-4.7', 2, 6, 'docs.grok.com/developers/models (até 200 mil tokens de entrada)'],
  ['gemini', 'gemini-3.8-flash', 0.75, 3.75, 'ai.google.dev/gemini-api/docs/pricing (válido até 31/12/2026)'],
  ['gemini', 'gemini-4-argon', 4, 20, 'ai.google.dev/gemini-api/docs/pricing (a partir de 01/12/2026)'],
] as const;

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
    for (const [prov, modelo, ent, sai, fonte] of PRECOS) {
      db.prepare(`INSERT OR IGNORE INTO modelo_preco VALUES (?, ?, ?, ?, ?, ?)`).run(prov, modelo, ent, sai, fonte, CONSULTA);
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
