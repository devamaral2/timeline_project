-- A devolucao da vaga gratis (spec #436, ADR 0068): o registro continua, marcado com o instante em que a vaga voltou, e o
-- limite deixa de o contar. A marca e gravada na transacao que encerra a execucao.
ALTER TABLE agent_usage ADD COLUMN refunded_at TEXT;
