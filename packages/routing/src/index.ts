/**
 * O roteamento de um pedido (o cliente do JEV, a configuracao e a decisao), sem banco e sem dominio: o que ele precisa
 * de fora (a chamada estruturada ao modelo, o relogio) chega por portas, injetado pelo worker. A decisao vira uma
 * atualizacao da execucao no `agents.db`, escrita por quem o chama. Casca vazia (#352): o conteudo entra na fatia do
 * roteamento.
 */
export const ROUTING_PACKAGE = "@repo/routing";
