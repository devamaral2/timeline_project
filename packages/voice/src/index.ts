/**
 * A frase falada vira um comando estruturado, sem banco e sem dominio: a chamada estruturada ao modelo chega por uma
 * porta, injetada pelo worker, e o resultado vira uma execucao do tipo `voice` no `agents.db`, escrita por quem o
 * chama. Casca vazia (#352): o conteudo entra na fatia da voz.
 */
export const VOICE_PACKAGE = "@repo/voice";
