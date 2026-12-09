# Conselho de IAs

Workspace web privado onde vários modelos de IA colaboram sobre a mesma pergunta: respostas independentes, revisão cruzada, síntese da coordenadora (Eva) com consensos, divergências e evidências, e transformação da decisão em plano de ação.

> **Estado:** MVP 0.1 funcional em **modo demonstração** (respostas rotuladas, sem IA, sem custo). Chamadas reais exigem chave no servidor, interruptor geral e autorização por provedor.

## Início rápido
```bash
npm ci
cp .env.example .env
npm run definir-senha
npm start          # http://127.0.0.1:3100
npm test
```

## O que tem
- Modos **Individual**, **Comparação**, **Conselho** (rodada independente → revisão cruzada → síntese) e **Execução** (decisões e planos de ação).
- `@agente` para direcionar, exclusão de participantes, limite de rodadas, interromper, retomar sem cobrança duplicada, solicitar revisão.
- Agentes editáveis (Eva, GPT, Claude, Grok, Codex, Gemini) e provedores compatíveis adicionáveis.
- Projetos isolados com salas, sessões, biblioteca de arquivos, memória versionada (fatos, regras, decisões, fontes), busca textual e por similaridade, exportação.
- Política de dados por projeto × provedor, tetos de gasto padrão sempre ativos (sessão US$ 1, projeto US$ 10/mês, provedor US$ 20/mês; configuráveis), custo estimado e real, auditoria imutável.
- Tema claro/escuro, responsivo, português.

## Documentação
| Documento | Conteúdo |
|---|---|
| [docs/ARQUITETURA.md](docs/ARQUITETURA.md) | Decisões técnicas, componentes, fluxo multiagente, custos |
| [docs/ESPECIFICACAO.md](docs/ESPECIFICACAO.md) | Requisitos, regras de negócio, API |
| [docs/MODELO_DADOS.md](docs/MODELO_DADOS.md) | Tabelas e regras no banco |
| [docs/PLANO_IMPLANTACAO.md](docs/PLANO_IMPLANTACAO.md) | Etapas, ativação controlada, indicadores, riscos |
| [docs/SEGURANCA.md](docs/SEGURANCA.md) | Ameaças e controles |
| [docs/INSTALACAO.md](docs/INSTALACAO.md) | Instalação e variáveis de ambiente |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Integrações corporativas e colaboração |
