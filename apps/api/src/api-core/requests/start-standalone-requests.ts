import type { ReserveUsage } from "@repo/agents/catalog";
import type { ModelSelection, RequestDto, StartEditRequestInput, StartVoiceRequestInput } from "@repo/contracts";
import { type AgentRunPayload, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { isAgentFileArtifactType, type AgentFileData, type ArtifactRepository, type TaskRepository } from "@repo/domain";
import { AgentFileInputError, AgentFileNotFoundError, type AgentFilesService } from "@repo/agent-files";
import { ForbiddenError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { refusedByRole } from "./free-limit";
import type { StandaloneRunClient, StandaloneRunKind, StandaloneRunRequest } from "../agent-runs/standalone-run-client";
import { assertConfigAdmin } from "../agent/config/agent-config-access";
import { InvalidInputError } from "../agent/errors/agent.errors";

/** O pedido completo como `GET /api/requests/:id` o devolve. */
export type RequestViewer = (userId: string, id: string) => Promise<RequestDto>;

/** A alteracao de um arquivo de skill ou agente (`POST /api/ai/config/edit-request`). */
export interface AgentFileEditInput {
  path: string;
  request: string;
  /** Estavel por pedido: reenviar devolve o pedido ja aceito, sem uma segunda execucao. */
  clientMessageId: string;
}

/** O Claude Code da assinatura so conversa (ADR 0037): a edicao roda no modelo do servidor e nao guarda essa escolha. */
function stepsModel(selection: ModelSelection | undefined): ModelSelection | undefined {
  return selection?.provider === "claude_code" ? undefined : selection;
}

/**
 * A criacao dos pedidos que nao sao conversa (`POST /api/requests/edit`, `/voice` e `/api/ai/config/edit-request`) sobre o
 * runtime dos agentes (S21 do plano da #352): cada um vira uma execucao avulsa do `agents.db`, que o worker pega. O que a
 * rota antiga conferia na entrada fica aqui (o usuario e o proprio, o dono para a configuracao do agente) e o que ela deixava
 * ao worker continua com o handler: a entidade que nao existe, o alimento que ainda calcula e o tipo errado terminam o pedido
 * `failed` (`invalid_input`, `conflict`), sem 404 nem 409 na criacao. Quem confere se o provedor e o modelo escolhidos valem
 * neste ambiente e a rota, antes daqui. A resposta de `edit` e de `voice` e o id da execucao, que `GET /api/requests/:id` le.
 */
export class StartStandaloneRequests {
  constructor(
    private readonly runtime: StandaloneRunClient,
    private readonly repositories: { tasks: Pick<TaskRepository, "findById">; artifacts: Pick<ArtifactRepository, "findById"> },
    private readonly files: Pick<AgentFilesService, "read">,
    private readonly view: RequestViewer,
    private readonly reserve: ReserveUsage,
  ) {}

  /**
   * `POST /api/requests/edit`, a edicao pela tela de detalhe (ADR 006). Skills e agentes mudam o comportamento de todos os
   * pedidos, entao so quem administra (o papel `admin`, #461; ADR 0004) edita: o pedido deles e uma `agent-file-edit` (o worker reescreve o arquivo com
   * backup), e o dos demais tipos e uma `entity-edit`.
   */
  async startEdit(input: StartEditRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    const isFile = input.entityType === "skill_artifact" || input.entityType === "agent_artifact";
    if (isFile) {
      assertConfigAdmin(actor);
      const path = await this.fileOf(input, actor.userId);
      if (path !== undefined) return this.enqueue(actor, "agent-file-edit", { path, request: input.text });
      // O artefato que nao e um arquivo editavel (nao e dele, nao existe, mudou de tipo, o arquivo saiu da pasta): o pedido
      // entra como a edicao da entidade, que o handler termina `failed` com `invalid_input`, como o pedido antigo terminava.
    }
    const model = stepsModel(input.model);
    return this.enqueue(
      actor,
      "entity-edit",
      { text: input.text, entityType: input.entityType, entityId: input.entityId, ...(model ? { model } : {}) },
      { projectId: await this.projectOf(input, actor.userId) },
    );
  }

  /** `POST /api/requests/voice`: a fala vira um pedido, e o pedido gera a tarefa. `clientMessageId` repetido devolve o pedido ja aceito. */
  async startVoice(input: StartVoiceRequestInput, actor: AuthenticatedUser): Promise<string> {
    return this.enqueue(actor, "voice", { transcript: input.transcript }, { dedupeKey: input.clientMessageId });
  }

  /**
   * `POST /api/ai/config/edit-request`: o dono pede a alteracao de um arquivo de skill ou agente. A rota ja conferiu o dono e
   * que o arquivo existe. Devolve o pedido inteiro, como a rota devolvia (a execucao como `GET /api/requests/:id` a mostra).
   */
  async startAgentFileEdit(input: AgentFileEditInput, actor: AuthenticatedUser): Promise<RequestDto> {
    const id = await this.enqueue(
      actor,
      "agent-file-edit",
      { path: input.path, request: input.request },
      { dedupeKey: input.clientMessageId },
    );
    return this.view(actor.userId, id);
  }

  /** O caminho do arquivo que o artefato aponta, quando ele e do usuario, do tipo pedido e o arquivo esta na pasta. */
  private async fileOf(input: StartEditRequestInput, userId: string): Promise<string | undefined> {
    const artifact = await this.repositories.artifacts.findById(input.entityId);
    const expected = input.entityType === "skill_artifact" ? "skill" : "agent";
    if (!artifact || artifact.userId !== userId || artifact.type !== expected || !isAgentFileArtifactType(artifact.type)) return undefined;
    const { path, missing } = artifact.data as AgentFileData;
    if (missing) return undefined;
    try {
      this.files.read(path);
    } catch (error) {
      if (error instanceof AgentFileNotFoundError || error instanceof AgentFileInputError) return undefined;
      throw error;
    }
    return path;
  }

  /** O projeto da tarefa alvo: o pedido o mostra, como o pedido antigo mostrava. So a tarefa tem projeto. */
  private async projectOf(input: StartEditRequestInput, userId: string): Promise<string | undefined> {
    if (input.entityType !== "task") return undefined;
    const task = await this.repositories.tasks.findById(input.entityId);
    return task && task.userId === userId && task.projectId ? task.projectId : undefined;
  }

  private async enqueue<K extends StandaloneRunKind>(
    { userId, admin }: AuthenticatedUser,
    kind: K,
    payload: AgentRunPayload<K>,
    options: { projectId?: string; dedupeKey?: string } = {},
  ): Promise<string> {
    // Conferido contra o contrato que o worker le: um campo a mais ou um texto grande demais faria a execucao falhar sem nova tentativa.
    const parsed = parseAgentRunPayload(kind, payload);
    if (!parsed?.success) throw new InvalidInputError("The request is not valid");
    // Quem paga e com que modelo (spec #436): a vaga gratis e tomada na transacao que cria a execucao; o reenvio nao gasta outra.
    const { model } = parsed.data as { model?: ModelSelection };
    const usage = await this.reserve({ userId, model, admin: admin === true }).catch((error: unknown) => {
      throw refusedByRole(error);
    });
    const request: StandaloneRunRequest<K> = {
      usage,
      userId,
      kind,
      payload: parsed.data as AgentRunPayload<K>,
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.dedupeKey ? { dedupeKey: options.dedupeKey } : {}),
    };
    return (await this.runtime.enqueueStandaloneRun(request)).run.id;
  }

  private assertSelf(userId: string, actor: AuthenticatedUser): void {
    if (userId !== actor.userId) throw new ForbiddenError("Sem permissão para acessar os dados deste usuário");
  }
}
