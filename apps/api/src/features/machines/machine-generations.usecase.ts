import { MACHINE_ID_PATTERN, type MachineGenerationJob, type MachineGenerationOrder, type MachineGenerationReceipt } from "@repo/contracts";
import { machineGenerationOutputSchema } from "@repo/contracts/schemas";
import type { SqliteMachineGenerationRepository } from "@repo/agents/store";
import { BadRequestError, NotFoundError } from "../../common/http-errors";

export type MachineGenerationQueue = Pick<SqliteMachineGenerationRepository, "waiting" | "claim" | "append">;

/** Sem o `agents.db` (so nos testes que nao o abrem) nao ha agente, e nada a gerar. */
const NO_QUEUE: MachineGenerationQueue = { waiting: async () => [], claim: async () => undefined, append: async () => false };

/**
 * O que o agente pede aos modelos do computador da pessoa (ADR 0107). O worker grava o pedido no `agents.db`; aqui a API so o entrega ao
 * app dono do computador e guarda o que ele devolve. Ela nao le a conversa, nao escolhe modelo e nao roda nada.
 */
export class MachineGenerationsUseCase {
  constructor(private readonly queue: MachineGenerationQueue = NO_QUEUE) {}

  /** As que o long poll entrega: so o id e o modelo; a conversa vai no `claim`. */
  async pending(userId: string, machineId: string): Promise<MachineGenerationOrder[]> {
    return (await this.queue.waiting(userId, machineId)).map(({ id, modelId }) => ({ id, kind: "generate", modelId }));
  }

  /** `POST .../generations/:generationId/claim`: o pedido inteiro, uma vez so. */
  async claim(userId: string, machineId: string, id: string): Promise<MachineGenerationJob> {
    this.check(machineId, id);
    const job = await this.queue.claim(userId, machineId, id);
    if (!job) throw new NotFoundError("Generation not found");
    return { modelId: job.modelId, request: job.request as Record<string, unknown> };
  }

  /** `POST .../generations/:generationId/output`: um pedaco, ou so o sinal de vida. */
  async output(userId: string, machineId: string, id: string, body: unknown): Promise<MachineGenerationReceipt> {
    this.check(machineId, id);
    const input = machineGenerationOutputSchema.safeParse(body);
    // Mensagem fixa: a do validador citaria o que o modelo escreveu.
    if (!input.success) throw new BadRequestError("Resposta do modelo inválida.");
    return { wanted: await this.queue.append(userId, machineId, id, input.data) };
  }

  private check(machineId: string, id: string): void {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    if (!MACHINE_ID_PATTERN.test(id)) throw new BadRequestError("O id do pedido não é válido.");
  }
}
