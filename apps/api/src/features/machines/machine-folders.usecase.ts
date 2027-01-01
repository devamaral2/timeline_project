import {
  MACHINE_FOLDER_ERROR_MESSAGES, MACHINE_ID_PATTERN, type MachineFolderAnswer, type MachineFolderErrorCode, type MachineFoldersDto, type OpenedMachineFolderDto,
} from "@repo/contracts";
import { machineFolderAnswerSchema, machineFoldersInputSchema, openMachineFolderInputSchema } from "@repo/contracts/schemas";
import { listMachines, MachineNotFoundError, type MachineStore, ProjectNotFoundError, type ProjectQuery } from "@repo/domain";
import { toProjectDto } from "../../api-core/dto/project.dto";
import { BadRequestError, HttpError, NotFoundError } from "../../common/http-errors";
import type { MachineFolderRequests } from "./machine-folder-requests";
import type { MachineOrderWaiters } from "./machine-order-waiters";

const refusal = (code: MachineFolderErrorCode) => new HttpError(409, MACHINE_FOLDER_ERROR_MESSAGES[code], { code });

/**
 * As pastas do computador da pessoa, vistas e abertas de longe (ADR 0102). A API nao le disco nenhum: pede ao app pelo long poll das
 * ordens, espera a resposta e a devolve. Quem decide o que se ve e se abre e o app, que confere o caminho de novo no disco dele; a
 * API guarda so que aquele computador tem uma pasta do projeto (ADR 0103), nunca o caminho.
 */
export class MachineFoldersUseCase {
  constructor(
    private readonly machines: MachineStore,
    private readonly requests: MachineFolderRequests,
    private readonly waiters: MachineOrderWaiters,
    private readonly projects: ProjectQuery,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** `POST /api/ai/machines/:machineId/folders`. */
  async list(userId: string, machineId: string, body: unknown): Promise<MachineFoldersDto> {
    const input = machineFoldersInputSchema.safeParse(body);
    // Mensagem fixa: a do validador cita o que veio no corpo.
    if (!input.success) throw new BadRequestError("Pasta do computador inválida.");
    await this.requireOnline(userId, machineId);
    const { path } = input.data;
    const { repository, projectId, folders, truncated } = await this.read(userId, machineId, path);
    const known = new Map((await this.projects.list(userId)).map((project) => [project.id, toProjectDto(project)]));
    // O id vem da configuracao do app: o de um projeto que a pessoa nao tem e como nao ter ligacao.
    const projectOf = (id: string | null) => (id === null ? null : (known.get(id) ?? null));
    return {
      path, repository, project: projectOf(projectId), truncated,
      folders: folders.map((folder) => ({ name: folder.name, repository: folder.repository, project: projectOf(folder.projectId) })),
    };
  }

  /** `POST /api/ai/machines/:machineId/folders/open`: o projeto da pessoa ligado a pasta naquele computador. */
  async open(userId: string, machineId: string, body: unknown): Promise<OpenedMachineFolderDto> {
    const input = openMachineFolderInputSchema.safeParse(body);
    if (!input.success) throw new BadRequestError("Pasta do computador inválida.");
    const { path, projectId, replace = false } = input.data;
    const project = await this.projects.find(userId, projectId);
    if (!project) throw new ProjectNotFoundError();
    await this.requireOnline(userId, machineId);
    const answer = await this.ask(userId, machineId, { kind: "link_folder", path, projectId, replace });
    if (answer.result !== "linked") throw refusal("folder_failed");
    // A tela ja mostra o computador do projeto, sem esperar o relato seguinte do app.
    await this.machines.linkProject(userId, machineId, projectId);
    return { project: toProjectDto(project) };
  }

  /** `POST /api/ai/machines/:machineId/folders/:requestId/answer`: 404 quando ninguem espera mais. */
  async answer(userId: string, machineId: string, requestId: string, body: unknown): Promise<void> {
    const answer = machineFolderAnswerSchema.safeParse(body);
    if (!answer.success) throw new BadRequestError("Resposta do computador inválida.");
    if (!this.requests.answer(userId, machineId, requestId, answer.data)) throw new NotFoundError("Pedido não encontrado.");
  }

  private async read(userId: string, machineId: string, path: string) {
    const answer = await this.ask(userId, machineId, { kind: "folders", path });
    if (answer.result !== "folders") throw refusal("folder_failed");
    return answer;
  }

  private async ask(userId: string, machineId: string, asked: Parameters<MachineFolderRequests["ask"]>[2]): Promise<Exclude<MachineFolderAnswer, { result: "refused" }>> {
    const answer = await this.requests.ask(userId, machineId, asked, () => this.waiters.wake(userId, machineId));
    if (answer === "busy") throw refusal("folders_busy");
    if (!answer) throw refusal("machine_no_answer");
    if (answer.result === "refused") throw refusal(answer.reason);
    return answer;
  }

  private async requireOnline(userId: string, machineId: string): Promise<void> {
    if (!MACHINE_ID_PATTERN.test(machineId)) throw new BadRequestError("O id do computador não é válido.");
    const machine = (await listMachines(this.machines, userId, this.clock())).find((entry) => entry.id === machineId);
    if (!machine) throw new NotFoundError(new MachineNotFoundError().message);
    if (!machine.online) throw refusal("machine_offline");
  }
}
