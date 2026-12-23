import { claudeCodeSelectionProblem, type ModelLists } from "../../api-core/requests/model-catalog";
import { modelOwnerFor } from "../../api-core/requests/model-owner";
import { getServerEnv, type ServerEnv } from "../../config/env";
import type { ClaudeLocalProblem } from "./person-agents.usecase";

/** O Claude (local) num agente: so o dono da maquina (ADR 0037), e um modelo que o programa dele informa. */
export function claudeLocalProblem(env: ServerEnv = getServerEnv(), lists?: ModelLists, ownerFor = modelOwnerFor): ClaudeLocalProblem {
  return async (userId, choice) => {
    if (userId !== (await ownerFor(choice, env))) return "O Claude (local) não está disponível para você.";
    const problem = await claudeCodeSelectionProblem(choice, env, lists);
    return problem && `O modelo ${choice.model} não está disponível no Claude (local).`;
  };
}
