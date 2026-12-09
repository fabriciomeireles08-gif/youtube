-- 002 — Imutabilidade completa de mensagem e síntese (corrige a lacuna da 001, que só protegia a coluna `conteudo`).
-- Regras:
--   * Identidade da mensagem (sessão, execução, rodada, etapa, autor, agente, provedor, modelo, origem,
--     chave de idempotência, criação) nunca muda, nem enquanto ela ainda está em andamento.
--   * Depois de finalizada (concluida, erro, cancelada, bloqueada, indisponivel), NENHUMA coluna muda.
--   * Mensagem em andamento só pode ir para um estado de andamento ou final (nunca "voltar").
--   * Mensagem e síntese nunca são apagadas. Correção = registro novo.
-- Fluxo normal preservado: INSERT em 'transmitindo' -> UPDATE de conteudo (streaming) -> UPDATE final único
-- (status, conteudo, erro, tokens, custo, duração, concluído_em); recuperação de partida (pendente/transmitindo -> cancelada).

CREATE TRIGGER mensagem_identidade_imutavel BEFORE UPDATE ON mensagem
WHEN OLD.id IS NOT NEW.id OR OLD.sessao_id IS NOT NEW.sessao_id OR OLD.execucao_id IS NOT NEW.execucao_id
  OR OLD.rodada IS NOT NEW.rodada OR OLD.etapa IS NOT NEW.etapa OR OLD.autor IS NOT NEW.autor
  OR OLD.agente_nome IS NOT NEW.agente_nome OR OLD.provedor_id IS NOT NEW.provedor_id OR OLD.modelo IS NOT NEW.modelo
  OR OLD.origem IS NOT NEW.origem OR OLD.chave_idempotencia IS NOT NEW.chave_idempotencia OR OLD.criado_em IS NOT NEW.criado_em
BEGIN SELECT RAISE(ABORT, 'identidade da mensagem (autor, modelo, origem, chave) é imutável'); END;

CREATE TRIGGER mensagem_finalizada_somente_leitura BEFORE UPDATE ON mensagem
WHEN OLD.status IN ('concluida','erro','cancelada','bloqueada','indisponivel')
BEGIN SELECT RAISE(ABORT, 'mensagem finalizada é imutável'); END;

CREATE TRIGGER mensagem_status_sem_regressao BEFORE UPDATE OF status ON mensagem
WHEN OLD.status IN ('pendente','transmitindo') AND NEW.status NOT IN ('transmitindo','concluida','erro','cancelada')
BEGIN SELECT RAISE(ABORT, 'transição de status inválida'); END;

CREATE TRIGGER mensagem_sem_exclusao BEFORE DELETE ON mensagem
BEGIN SELECT RAISE(ABORT, 'mensagem não pode ser excluída (correção é um registro novo)'); END;

CREATE TRIGGER sintese_imutavel BEFORE UPDATE ON sintese
BEGIN SELECT RAISE(ABORT, 'síntese é imutável'); END;

CREATE TRIGGER sintese_sem_exclusao BEFORE DELETE ON sintese
BEGIN SELECT RAISE(ABORT, 'síntese não pode ser excluída'); END;
