import { HttpError } from "../../common/http-errors";
import type { ThreadStore } from "./thread-store";

const unavailable = (): never => {
  throw new HttpError(503, "The agent runtime is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: as rotas existem e respondem 503. */
export const unavailableThreadStore: ThreadStore = {
  list: unavailable,
  get: unavailable,
  runs: unavailable,
  setSituation: unavailable,
  assignProject: unavailable,
};
