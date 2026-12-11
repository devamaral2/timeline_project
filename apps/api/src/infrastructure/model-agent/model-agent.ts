import type { AgentTraceDto } from "@repo/contracts";

/**
 * O que sobrou do modo modelo proprio (ADR 0019): os provedores `anthropic`, `openai` e `openrouter` rodam pelo agente
 * geral do pi (ADR 0038). Aqui ficam so os tipos que o Claude Code da assinatura (ADR 0037) usa para devolver o turno.
 */

export interface ModelReply {
  text: string;
  trace: AgentTraceDto;
}

/** Recusa, configuracao ou falha depois que uma ferramenta ja agiu: repetir o turno nao ajuda ou repetiria acoes. */
export class ModelRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelRequestError";
  }
}
