import type { MachineDto, MachineReportResult, MachinesDto } from "@repo/contracts";
import { MACHINE_ID_PATTERN } from "@repo/contracts";
import { machineReportSchema } from "@repo/contracts/schemas";
import { listMachines, MachineError, MachineNotFoundError, type MachineStore, removeMachine, reportMachine } from "@repo/domain";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";

/**
 * As maquinas da pessoa (spec #501, ticket #526). A forma do relato e fechada no contrato (nada de credencial, e-mail,
 * plano, caminho nem usuario do sistema tem onde entrar); o limite, o "nao duplica" e o isolamento sao do dominio.
 */
export class MachinesUseCase {
  constructor(
    private readonly store: MachineStore,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<MachinesDto> {
    return { machines: await listMachines(this.store, userId, this.clock()) };
  }

  async report(userId: string, machineId: string, body: unknown): Promise<MachineReportResult> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    const report = machineReportSchema.safeParse(body);
    // Mensagem fixa: a do validador cita os nomes de campo que vieram no corpo.
    if (!report.success) throw new BadRequestError("Relato do computador inválido.");
    return { machine: await this.answer(() => reportMachine(this.store, userId, machineId, report.data, this.clock())) };
  }

  async remove(userId: string, machineId: string): Promise<void> {
    await this.answer(() => removeMachine(this.store, userId, machineId));
  }

  /** Os erros do dominio como a resposta os diz: o `code` e o que a tela traduz. */
  private async answer<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof MachineNotFoundError) throw new NotFoundError(error.message);
      if (error instanceof MachineError) throw new HttpError(409, error.message, { code: error.code });
      throw error;
    }
  }
}

export type { MachineDto };
