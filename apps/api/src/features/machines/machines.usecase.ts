import type { MachineDto, MachineReportResult, MachineRequestResult, MachinesDto } from "@repo/contracts";
import { MACHINE_ID_PATTERN, MACHINE_MODEL_ID_PATTERN } from "@repo/contracts";
import { localModelCatalogItems } from "@repo/contracts/local-models";
import { machineModelRequestSchema, machineReportSchema } from "@repo/contracts/schemas";
import { listMachines, MachineError, MachineNotFoundError, type MachineStore, removeMachine, reportMachine, requestMachineModel } from "@repo/domain";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import type { OllamaModelsUseCase } from "../ollama-models/ollama-models.usecase";

/**
 * As maquinas da pessoa (spec #501, ticket #526) e o que se pede a elas de longe (spec #524, ticket #532). A forma do relato e
 * fechada no contrato (nada de credencial, e-mail, plano, caminho nem usuario do sistema tem onde entrar); o limite, o "nao
 * duplica", o isolamento e as regras do pedido de longe sao do dominio.
 */
export class MachinesUseCase {
  constructor(
    private readonly store: MachineStore,
    /** O que o computador baixa: um modelo sugerido ou um do Ollama. */
    private readonly downloads: Pick<OllamaModelsUseCase, "download">,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<MachinesDto> {
    // O catalogo e o mesmo arquivo que o app embute: o web o mostra antes de existir computador (ADR 0093).
    return { machines: await listMachines(this.store, userId, this.clock()), catalog: localModelCatalogItems() };
  }

  async report(userId: string, machineId: string, body: unknown): Promise<MachineReportResult> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    const report = machineReportSchema.safeParse(body);
    // Mensagem fixa: a do validador cita os nomes de campo que vieram no corpo.
    if (!report.success) throw new BadRequestError("Relato do computador inválido.");
    return this.answer(() => reportMachine(this.store, userId, machineId, report.data, this.clock()));
  }

  /** A pessoa pede, de longe, baixar um modelo sugerido ou do Ollama, parar o download ou apagar o arquivo. */
  async request(userId: string, machineId: string, modelId: string, body: unknown): Promise<MachineRequestResult> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    if (!MACHINE_MODEL_ID_PATTERN.test(modelId)) throw new BadRequestError("O id do modelo não é válido.");
    const request = machineModelRequestSchema.safeParse(body);
    if (!request.success) throw new BadRequestError("Pedido ao computador inválido.");
    const { action } = request.data;
    const spec = action === "download" ? await this.downloads.download(modelId) : null;
    return { machine: await this.answer(() => requestMachineModel(this.store, userId, machineId, modelId, action, spec, this.clock())) };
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
      // O modelo que o computador nao tem nem se pediu e como o computador que nao existe: nao ha o que pedir.
      if (error instanceof MachineError) throw new HttpError(error.code === "model_not_on_machine" ? 404 : 409, error.message, { code: error.code });
      throw error;
    }
  }
}

export type { MachineDto };
