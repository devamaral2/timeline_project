import { type AgentRunPayload, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import type { Artifact, FoodData } from "@repo/domain";
import type { StandaloneRunClient } from "../agent-runs/standalone-run-client";

/**
 * O alimento que espera os nutrientes: o que a execucao `food-generation` precisa saber dele. A revisao e a descricao sao as
 * que o pedido viu: o worker so grava o resultado se o alimento ainda e esse (conferido de novo na transacao da escrita).
 */
export type PendingFood = Pick<Artifact, "id" | "name" | "revision"> & { userId: string; projectId?: string | null; description: string };

/**
 * O alimento que acabou de ser gravado espera os nutrientes? A mesma conta do gatilho antigo (`startFoodGeneration`, do
 * dominio): um artefato `food` de um usuario com a geracao `pending`. `undefined` para qualquer outro.
 */
export function pendingFoodOf(artifact: Pick<Artifact, "id" | "userId" | "type" | "name" | "revision" | "projectId" | "data">): PendingFood | undefined {
  const food = artifact.data as FoodData;
  if (artifact.type !== "food" || food.generation?.status !== "pending" || !artifact.userId) return undefined;
  return {
    id: artifact.id, userId: artifact.userId, name: artifact.name, revision: artifact.revision, projectId: artifact.projectId,
    description: food.description,
  };
}

/**
 * O gatilho da geracao dos nutrientes sobre o runtime dos agentes (S21 do plano da #352, D11): abre uma execucao
 * `food-generation` para o alimento, idempotente por `dedupeKey` = id do artefato (chamar de novo, pelo reenvio, pela retomada ou
 * pela varredura dos alimentos pendentes, devolve a mesma execucao). Devolve o id da execucao, e `undefined` para o que nao
 * e um alimento pendente.
 *
 * Chame DEPOIS de o alimento estar gravado no `app.db`: o handler confere o dono, a revisao e a descricao e, sem o alimento,
 * termina `skipped` sem tentar de novo (o alimento nao existe mais ou mudou; ninguem espera o resultado). Uma execucao aberta
 * antes da gravacao poderia ser pega antes dela e deixar o alimento `pending` para sempre. Um alimento gravado sem a execucao
 * (a queda entre as duas gravacoes) se repara chamando isto de novo para ele.
 *
 * Cancelar a execucao pelas rotas de pedido e 409 (apague o alimento); o cancelamento pelas rotas de execucao e do worker,
 * que fecha o alimento como `failed`.
 */
export async function startFoodGenerationRun(runs: StandaloneRunClient, food: PendingFood): Promise<string> {
  const payload = { artifactId: food.id, expectedRevision: food.revision, name: food.name, description: food.description };
  const parsed = parseAgentRunPayload("food-generation", payload);
  if (!parsed?.success) throw new Error(`The food-generation payload is not valid: ${parsed ? parsed.error.message : "unknown kind"}`);
  const { run } = await runs.enqueueStandaloneRun({
    userId: food.userId,
    kind: "food-generation",
    payload: parsed.data as AgentRunPayload<"food-generation">,
    dedupeKey: food.id,
    ...(food.projectId ? { projectId: food.projectId } : {}),
  });
  return run.id;
}
