import { HttpError } from "../../common/http-errors";
import type { ScheduledTaskStore } from "./scheduled-task-store";

const unavailable = (): never => {
  throw new HttpError(503, "The agent runtime is not configured on this server");
};

/** O que a API usa quando nao abriu o `agents.db`: as rotas das tarefas agendadas existem e respondem 503. */
export const unavailableScheduledTaskStore: ScheduledTaskStore = {
  create: unavailable,
  createdFrom: unavailable,
  get: unavailable,
  list: unavailable,
  runsOf: unavailable,
  edit: unavailable,
  remove: unavailable,
  startRun: unavailable,
};
