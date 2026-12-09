// Checagem de versão do Node ANTES de qualquer coisa (arquivo .mjs puro: roda mesmo em Node sem suporte a TypeScript).
// Faixa suportada: ver "engines" no package.json. Testado em: 22.18.0 e 24.22.1. O projeto usa recursos experimentais
// (execução direta de TypeScript e node:sqlite), por isso a faixa é FECHADA: majors novos só entram depois de testados.
export const NODE_MINIMO = [22, 18, 0];
export const NODE_MAJOR_MAXIMO = 24;

export function verificarNode(versao = process.versions.node, recursos = process.features) {
  const [maj, min, pat] = String(versao).split('.').map((x) => Number.parseInt(x, 10) || 0);
  const abaixo = maj < NODE_MINIMO[0] || (maj === NODE_MINIMO[0] && (min < NODE_MINIMO[1] || (min === NODE_MINIMO[1] && pat < NODE_MINIMO[2])));
  if (abaixo) {
    return { ok: false, mensagem: `Node.js ${versao} é antigo demais. O Conselho de IAs exige Node ${NODE_MINIMO.join('.')} ou superior (até ${NODE_MAJOR_MAXIMO}.x). Instale a versão indicada em .nvmrc (nvm install; nvm use).` };
  }
  if (maj > NODE_MAJOR_MAXIMO) {
    return { ok: false, mensagem: `Node.js ${versao} ainda não foi testado com o Conselho de IAs (faixa suportada: ${NODE_MINIMO.join('.')} a ${NODE_MAJOR_MAXIMO}.x). O projeto depende de recursos experimentais do Node (TypeScript direto e node:sqlite) que mudam entre versões. Use a versão de .nvmrc (nvm use).` };
  }
  if (!recursos || !recursos.typescript) {
    return { ok: false, mensagem: `Este Node.js (${versao}) está sem suporte a executar TypeScript (type stripping). Não use --no-experimental-strip-types; use a versão de .nvmrc.` };
  }
  return { ok: true, mensagem: '' };
}

const r = verificarNode();
if (!r.ok) {
  console.error(`\nERRO: ${r.mensagem}\n`);
  process.exit(1);
}
