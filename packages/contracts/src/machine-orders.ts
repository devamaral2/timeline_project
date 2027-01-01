/**
 * O que a pessoa e o agente pedem, de longe, ao app do computador dela. `GET /api/ai/machines/:machineId/orders` e um long poll por SSE:
 * acaba na primeira leva de ordens ou em cerca de `MACHINE_ORDERS_WAIT_SECONDS`, e cada frame `data:` e uma `MachineOrder`. Um app por
 * computador escuta de cada vez. A de pasta (ADR 0102) se responde em `/folders/:requestId/answer` e a de gerar (ADR 0107) se pega em
 * `/generations/:generationId/claim`: a API nunca fala com o computador por conta propria nem roda modelo.
 */
import type { MachineFolderOrder } from "./machine-folders";
import type { MachineGenerationOrder } from "./machine-generations";

/** Quanto o app espera, em cada chamada, por uma ordem; sem ordem a resposta acaba vazia e ele chama de novo. */
export const MACHINE_ORDERS_WAIT_SECONDS = 25;

export type MachineOrder = MachineFolderOrder | MachineGenerationOrder;
