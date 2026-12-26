import { artifactModelOf } from "@repo/domain";
import { z } from "zod";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ApplyAgentChangesUseCase } from "./apply-agent-changes.usecase";
import { FOOD_TEXT_CHARS, LONG_TEXT_CHARS } from "../../http/input-limits";

export const applyAgentChangesOperation = {
  method: "POST",
  path: "/api/agent/changes",
  status: 200,
  authentication: "gateway-session",
  inputLimits: { text: { content: LONG_TEXT_CHARS, description: LONG_TEXT_CHARS, foods: FOOD_TEXT_CHARS } },
  idempotent: true,
} as const satisfies ApiRouteOperation;

/** O corpo, so para o documento: cada lista traz os objetos do `apply_changes` e quem os valida de verdade e o dominio. */
const entry = z.looseObject({});
export const applyAgentChangesBody = z.object({
  projectId: z.string().optional().describe("O projeto padrao do lote, para o que nasce sem projeto dito."),
  tasks: z.array(entry).max(50).optional().describe("Tarefas novas, em ordem. `subtaskOf` e a posicao da principal."),
  notes: z.array(entry).max(50).optional().describe("Notas novas (artefatos em markdown); `taskIndex` ou `taskId` as liga a uma tarefa."),
  taskEdits: z.array(entry).max(50).optional().describe("Edicoes de tarefas que existem, com valores absolutos."),
  artifactEdits: z.array(entry).max(50).optional().describe("Edicoes de artefatos que existem, com valores absolutos."),
  series: z.array(entry).max(50).optional().describe("Series novas (tarefas que se repetem)."),
  seriesEdits: z.array(entry).max(50).optional().describe("Mudancas em series existentes, de hoje em diante."),
});

/** A resposta, so para o documento. */
export const applyAgentChangesResult = z.object({
  replayed: z.boolean().describe("A chamada repetia uma ja gravada: nada foi gravado, e isto e o que ja existia."),
  taskIds: z.array(z.string()),
  noteIds: z.array(z.string()),
  seriesIds: z.array(z.string()),
  seriesEditedIds: z.array(z.string()),
  createdProjects: z.array(z.object({ id: z.string(), name: z.string() })),
  touched: z.array(entry).describe("As tarefas e os artefatos que o lote criou ou mudou."),
  message: z.string().describe("A frase pronta que o agente le."),
});

const MODEL_PROVIDER_HEADER = "x-braid-model-provider";
const MODEL_HEADER = "x-braid-model";

const one = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value) || undefined;

/** `POST /api/agent/changes`: o lote de tarefas e artefatos que o agente grava de uma vez, tudo ou nada. */
export function applyAgentChangesRoute(applyChanges: ApplyAgentChangesUseCase): ApiRoute {
  return {
    ...applyAgentChangesOperation,
    handler: ({ body, actor, headers }) =>
      applyChanges.execute(body, actor, {
        idempotencyKey: one(headers["idempotency-key"]),
        runId: actor.runId,
        writer: artifactModelOf(one(headers[MODEL_PROVIDER_HEADER]), one(headers[MODEL_HEADER])),
      }),
  };
}
