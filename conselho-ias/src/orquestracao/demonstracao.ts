/**
 * Conteúdo de DEMONSTRAÇÃO: texto fixo montado por regras, sem nenhuma IA.
 * Serve para navegar no fluxo antes de autorizar chamadas pagas. Sempre começa com o rótulo abaixo
 * e é gravado com origem = 'demonstracao'.
 */
export const ROTULO_DEMO = '⚠ DEMONSTRAÇÃO — texto gerado por regra fixa, sem IA. Não use para decidir.';

function tema(pergunta: string): string {
  const t = pergunta.replace(/@\w+/g, '').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? `${t.slice(0, 90)}…` : t || 'o tema proposto';
}

const ENFOQUE: Record<string, { foco: string; ponto: string; risco: string }> = {
  gpt: { foco: 'estratégia e dados', ponto: 'definir indicadores de base (linha de base) antes de mudar o processo', risco: 'decidir sem dados históricos confiáveis' },
  claude: { foco: 'qualidade e arquitetura', ponto: 'documentar o processo atual e os critérios de aceite antes de implantar', risco: 'solução sem padronização nem rastreabilidade' },
  grok: { foco: 'contraponto', ponto: 'testar a premissa principal com um piloto pequeno antes de escalar', risco: 'viés de confirmação: assumir que o problema é o que parece' },
  codex: { foco: 'automação', ponto: 'automatizar a coleta de dados com integração somente leitura', risco: 'automatizar um processo ainda instável' },
  gemini: { foco: 'pesquisa ampla', ponto: 'comparar com referências de mercado antes de escolher', risco: 'referências externas que não se aplicam à realidade local' },
};

function enfoque(agenteId: string) {
  return ENFOQUE[agenteId] ?? { foco: 'análise geral', ponto: 'estruturar o problema em etapas verificáveis', risco: 'escopo indefinido' };
}

export function respostaDemo(agenteId: string, nome: string, pergunta: string): string {
  const e = enfoque(agenteId);
  return [
    ROTULO_DEMO, '',
    `**${nome} — visão de ${e.foco}** sobre: _${tema(pergunta)}_`, '',
    `1. **Ponto principal:** ${e.ponto}.`,
    `2. **Risco:** ${e.risco}.`,
    `3. **Próximo passo sugerido:** levantar os dados mínimos e validar com o responsável da área.`, '',
    '_Confiança: não se aplica (conteúdo de demonstração)._',
  ].join('\n');
}

export function revisaoDemo(agenteId: string, nome: string, outros: { nome: string; agenteId: string }[]): string {
  const e = enfoque(agenteId);
  const [a, b] = outros;
  return [
    ROTULO_DEMO, '',
    `**Revisão cruzada de ${nome}**`, '',
    a ? `- **Concordo com ${a.nome}** no ponto sobre ${enfoque(a.agenteId).ponto}.` : '- Sem outras respostas para revisar.',
    b ? `- **Divirjo de ${b.nome}:** antes de "${enfoque(b.agenteId).ponto}", priorizaria ${e.ponto}.` : '',
    `- **Lacuna:** nenhuma resposta trouxe dados numéricos que sustentem a recomendação.`,
    `- **Posição final:** mantenho a minha, incorporando o ponto de ${a?.nome ?? 'outros agentes'}.`,
  ].filter(Boolean).join('\n');
}

export function sinteseDemo(participantes: { nome: string; agenteId: string }[]) {
  const nomes = participantes.map((p) => p.nome);
  const [a, b] = participantes;
  return {
    consensos: ['Levantar dados mínimos antes de decidir (demonstração).', 'Validar com o responsável da área (demonstração).'],
    divergencias: a && b ? [{
      tema: 'O que fazer primeiro (demonstração)',
      posicoes: [{ agente: a.nome, posicao: enfoque(a.agenteId).ponto }, { agente: b.nome, posicao: enfoque(b.agenteId).ponto }],
      avaliacao: 'Exemplo de como as divergências aparecem; não é uma análise real.',
    }] : [],
    evidencias: [{ afirmacao: 'Nenhuma evidência real: conteúdo de demonstração.', agente: 'Eva', tipo: 'hipotese', verificar: true }],
    riscos: ['Usar este texto como se fosse análise real.'],
    recomendacao: 'Conecte ao menos um provedor real (com autorização) para obter uma análise de verdade.',
    sintese: `${ROTULO_DEMO}\n\nParticiparam: ${nomes.join(', ') || 'ninguém'}. Este quadro mostra o formato da síntese: consensos, divergências, evidências, riscos e recomendação.`,
  };
}

/** Acrescenta, no texto de demonstração, os trechos que a busca local recuperou. Não é análise de modelo. */
export function anexarFontesDemo(texto: string, trechos: { nome: string; ordem: number; texto: string }[]): string {
  if (!trechos.length) return texto;
  const linhas = trechos.slice(0, 3).map((t) => `- ${t.nome} (trecho ${t.ordem}): ${t.texto.replace(/\s+/g, ' ').slice(0, 320)}`);
  const resto = trechos.length > 3 ? [`- … e mais ${trechos.length - 3} trecho(s) no contexto que iria ao modelo.`] : [];
  return [
    texto, '',
    '**Fontes recuperadas na biblioteca deste projeto** (busca local, sem IA; isto não é análise do modelo):',
    ...linhas, ...resto,
  ].join('\n');
}

/** Entrega o texto em pedaços, imitando o streaming, para a interface ser testada de ponta a ponta. */
export async function transmitirDemo(texto: string, atrasoMs: number, sinal: AbortSignal, aoTexto: (d: string) => void): Promise<void> {
  const pedacos = texto.match(/\S+\s*/g) ?? [texto];
  for (let i = 0; i < pedacos.length; i += 3) {
    if (sinal.aborted) throw Object.assign(new Error('Interrompido.'), { name: 'AbortError' });
    aoTexto(pedacos.slice(i, i + 3).join(''));
    if (atrasoMs > 0) await new Promise((r) => setTimeout(r, atrasoMs));
  }
}
