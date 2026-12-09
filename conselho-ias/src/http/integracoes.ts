/**
 * Catálogo de integrações corporativas. Nenhuma está conectada: todas começam SOMENTE LEITURA
 * e só serão ativadas com autorização explícita (ver docs/ROADMAP.md).
 */
export const INTEGRACOES = [
  { id: 'mcp', nome: 'MCP (Model Context Protocol)', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Conector padrão para ferramentas e fontes de dados; cada servidor MCP terá lista de ferramentas permitidas.' },
  { id: 'sankhya', nome: 'ERP Sankhya', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Consulta de pedidos, notas e estoques via API oficial, com usuário técnico de leitura.' },
  { id: 'wpms', nome: 'WPMS', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Indicadores de armazém e movimentações (SQL Server, réplica ou visão de leitura).' },
  { id: 'almoxarifado', nome: 'Sistema de Almoxarifado Fio Forte', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Saldos, requisições e inventário pela API do sistema (MCP almox-saldo já existe como base).' },
  { id: 'sharepoint', nome: 'SharePoint / Microsoft 365', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Biblioteca de documentos via Microsoft Graph com escopo restrito a sites autorizados.' },
  { id: 'pendencias', nome: 'Painel de pendências Fio Forte', situacao: 'planejada', acesso: 'somente leitura', descricao: 'Leitura das pendências abertas para alimentar sessões do Conselho.' },
];
