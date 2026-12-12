import { HttpError } from "../../common/http-errors";
import type { AgentRuntimeClient } from "./agent-runtime-client";

const unavailable = (): never => {
  throw new HttpError(503, "The agent runtime is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: as rotas existem e respondem 503, em vez de sumirem do documento. */
export const unavailableAgentRuntimeClient: AgentRuntimeClient = {
  createRun: unavailable,
  createTurn: unavailable,
  createConversationTurn: unavailable,
  getConversation: unavailable,
  setRunMeta: unavailable,
  listRuns: unavailable,
  getRun: unavailable,
  cancelRun: unavailable,
  readUpdates: unavailable,
};
