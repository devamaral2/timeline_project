import { HttpError } from "../../common/http-errors";
import type { LocalChats } from "./local-chats";

/** O que a API usa quando nao abriu o `agents.db`: a rota existe e responde 503, em vez de sumir do documento. */
export const unavailableLocalChats: LocalChats = {
  report: async () => {
    throw new HttpError(503, "The agent runtime is not configured on this server");
  },
};
