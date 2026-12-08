import { RetryableJobError } from "../../infrastructure/jobs/jobs.service";
import type { RequestProgress } from "./request-view";

/**
 * So quem ainda detem o job age. `progress` recusa quando a posse venceu, e a fila so entrega o job a outro worker
 * depois disso: um que ficou parado nao marca nem age junto com o que o substituiu (ADR 0036).
 */
export async function holdLease(
  context: { progress(value: RequestProgress): Promise<void> },
  value: RequestProgress = {},
): Promise<void> {
  try {
    await context.progress(value);
  } catch {
    throw new RetryableJobError("A posse do job venceu antes de agir");
  }
}
