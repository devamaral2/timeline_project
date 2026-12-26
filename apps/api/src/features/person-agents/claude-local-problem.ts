import { chatSelectionProblem, type ModelLists } from "../../api-core/requests/model-catalog";
import { modelOwnerFor } from "../../api-core/requests/model-owner";
import { getServerEnv, type ServerEnv } from "../../config/env";
import type { ClaudeLocalProblem } from "./person-agents.usecase";

/** O Claude (local) num agente: so o dono da maquina (ADR 0037), um modelo que o programa dele informa e o que ele aceita. */
export function claudeLocalProblem(env: ServerEnv = getServerEnv(), lists?: ModelLists, ownerFor = modelOwnerFor): ClaudeLocalProblem {
  return async (userId, choice) => {
    if (userId !== (await ownerFor(choice, env))) return { message: "O Claude (local) não está disponível para você." };
    const problem = await chatSelectionProblem(choice, undefined, env, lists);
    // O nivel e as chaves tem a mensagem e o codigo proprios; o resto e o modelo que o programa nao informa.
    if (!problem || problem.code === "invalid_input") return problem;
    return { message: `O modelo ${choice.model} não está disponível no Claude (local).` };
  };
}
