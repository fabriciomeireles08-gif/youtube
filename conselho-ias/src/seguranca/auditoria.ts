import { agora, type Banco } from '../db.ts';
import { redigir } from './redacao.ts';

export function auditar(db: Banco, acao: string, alvo = '', detalhe: Record<string, unknown> = {}): void {
  db.prepare('INSERT INTO auditoria (quando, acao, alvo, detalhe) VALUES (?, ?, ?, ?)')
    .run(agora(), acao, alvo, redigir(JSON.stringify(detalhe)));
}
