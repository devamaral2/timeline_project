-- O turno pedido de longe a um modelo do computador (ADR 0093) saiu: o modelo agora e um provedor do agente, e o pedido de geracao mora
-- no `agents.db` (ADR 0107). As linhas ja se apagavam em sete dias; a conversa de cada uma continua no `agents.db`.
DROP TABLE machine_orders;
