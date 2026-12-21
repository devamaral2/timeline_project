-- O que o uso gratis atende sem gastar vaga (spec #436, ADR 0068): o registro diz `free`, entao a chave do app pode pagar, mas
-- `counted = 0` o tira da contagem. Sao a mensagem que e so o link de um video (quem conta e a transcricao) e o calculo de um
-- alimento, que segue o pedido que o criou ou o saldo de quem o criou.
ALTER TABLE agent_usage ADD COLUMN counted INTEGER NOT NULL DEFAULT 1;
