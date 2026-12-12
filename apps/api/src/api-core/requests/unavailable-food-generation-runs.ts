import type { FoodGenerationRunsPort } from "@repo/domain";
import { HttpError } from "../../common/http-errors";

/**
 * O que a API registra no `app.db` quando nao abriu o `agents.db`: a execucao `food-generation` nao pode ser aberta (a falha
 * depois do commit sai no log, sem desfazer o alimento) e o alimento fica pendente ate a varredura do worker alcanca-lo.
 */
export const unavailableFoodGenerationRuns: FoodGenerationRunsPort = {
  start: async () => {
    throw new HttpError(503, "The agents database is not configured on this server");
  },
};
