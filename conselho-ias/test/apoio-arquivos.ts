import ExcelJS from 'exceljs';

/** PDF mínimo (Helvetica, uma linha por página) para os testes de extração. Só ASCII. */
export function pdfComPaginas(paginas: string[]): Buffer {
  const n = paginas.length;
  const fontId = 3 + n * 2;
  const kids = paginas.map((_, i) => `${3 + i * 2} 0 R`).join(' ');
  const objetos = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Count ${n} /Kids [${kids}] >>\nendobj\n`,
  ];
  paginas.forEach((texto, i) => {
    const pageId = 3 + i * 2;
    const contentId = pageId + 1;
    const escaped = texto.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 18 Tf 72 720 Td (${escaped}) Tj ET`;
    objetos.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj\n`);
    objetos.push(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
  });
  objetos.push(`${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objetos) {
    offsets.push(Buffer.byteLength(body));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body);
  let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  const trailer = `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'latin1');
}

export async function xlsxComLinhas(linhas: (string | number)[][], nome = 'Estoque'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(nome);
  for (const linha of linhas) ws.addRow(linha);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const b64 = (buf: Buffer | string) => Buffer.from(buf).toString('base64');
