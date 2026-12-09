# CLAUDE.md — Conselho de IAs

Workspace privado de colaboração entre modelos de IA. Dono: Fabrício (Diretor de Logística). Português brasileiro.

- Node.js 22.18–24 (`.nvmrc`, `engines` estrito e checagem no boot) executa TypeScript direto (só sintaxe "apagável": sem enum, sem parameter properties; imports com `.ts` e `import type`).
- Testes: `npm test` (node:test). Nada está pronto sem teste passando e fluxo verificado na interface.
- Regras invioláveis: nunca apresentar demonstração como real (campo `origem`); agente real nunca recebe conteúdo de demonstração; nenhuma chamada paga sem as 3 travas; chaves só no ambiente do servidor; mensagens finalizadas, versões de memória e auditoria são imutáveis; esquema muda só por nova migração numerada; toda consulta de contexto filtra por projeto.
- Documentos: PDF (`pdfjs-dist`) e .xlsx (`exceljs`) são extraídos no servidor, com teto de páginas/linhas/tempo. O modelo recebe os trechos FTS5 relevantes, não o início do arquivo. Alerta de prompt injection **bloqueia** o envio por padrão (`CONSELHO_POLITICA_INJECAO`).
- Confirmar com o dono antes de: ativar chamadas pagas, conectar dados corporativos, publicar, migração destrutiva.
- Arquitetura e decisões: docs/ARQUITETURA.md.
