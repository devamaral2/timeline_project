import type { AgentRunDto, CreateAgentRunInput } from "@repo/contracts";
import { ProjectNotFoundError, type ProjectQuery } from "@repo/domain";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ReserveUsage } from "@repo/agents/catalog";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O tipo de conversa que aceita turnos por esta rota: o chat. A `local` e o chat do desktop, relatado de fora. */
const TURN_CONVERSATION_KIND = "chat";

/**
 * Abre uma execucao de agente do usuario: abre a propria thread (no projeto que o pedido nomeia, ou no padrao da pessoa) ou,
 * com `threadId`, entra na thread dela (404 se nao e do usuario). Com `conversationId`,
 * e o proximo turno da conversa: os turnos dela rodam um por vez, na ordem, e o projeto e o da conversa. A conversa que nao
 * existe, e de outro usuario ou e local responde 404, igual nos tres casos; criar a conversa fica fora desta rota.
 */
export class CreateAgentRunUseCase {
  constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly projects: Pick<ProjectQuery, "find">,
    private readonly reserve: ReserveUsage,
  ) {}

  /** `idempotencyKey`: o `Idempotency-Key` do cliente, que e a identidade do turno (so vale com conversa). */
  async execute(input: CreateAgentRunInput, actor: AuthenticatedUser, options: { idempotencyKey?: string } = {}): Promise<AgentRunDto> {
    if (input.threadId !== undefined && (input.conversationId !== undefined || input.projectId !== undefined)) {
      throw new InvalidInputError("threadId takes the project of the thread and is not combined with projectId or conversationId");
    }
    if (input.conversationId !== undefined) return this.openTurn(input.conversationId, input, actor, options.idempotencyKey);

    // O projeto mora em `app.db` e a execucao em `agents.db`: a ligacao e logica, entao a posse se confere aqui.
    if (input.projectId !== undefined && !(await this.projects.find(actor.userId, input.projectId))) {
      throw new ProjectNotFoundError();
    }
    const usage = await this.reserve({ userId: actor.userId, admin: actor.admin === true });
    const run = await this.runtime.createRun({ userId: actor.userId, prompt: input.prompt, projectId: input.projectId, threadId: input.threadId, usage });
    return toAgentRunDto(run);
  }

  private async openTurn(conversationId: string, input: CreateAgentRunInput, actor: AuthenticatedUser, idempotencyKey?: string): Promise<AgentRunDto> {
    const conversation = await this.runtime.getConversation(actor.userId, conversationId);
    if (!conversation || conversation.kind !== TURN_CONVERSATION_KIND) throw new NotFoundError("Conversation not found");
    // O turno herda o projeto da conversa; um `projectId` diferente no corpo nao some em silencio, e recusado.
    if (input.projectId !== undefined && input.projectId !== conversation.projectId) {
      throw new InvalidInputError("projectId does not match the conversation's project");
    }
    const usage = await this.reserve({ userId: actor.userId, admin: actor.admin === true });
    const turn = await this.runtime.createTurn({ userId: actor.userId, conversationId, prompt: input.prompt, idempotencyKey, usage });
    // A conversa pode ter sido apagada entre a conferencia e a gravacao.
    if (!turn) throw new NotFoundError("Conversation not found");
    return toAgentRunDto(turn);
  }
}
