import type { ProjectQuery } from "@repo/domain";
import type { ConversationRuntimeClient } from "../../api-core/agent-runs/conversation-runtime-client";
import type { RequestTargets } from "../../api-core/requests/request-targets";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { chooseProject, movedMessage, type ConversationProjectResult, type SetConversationProjectUseCase } from "./set-conversation-project.usecase";

/**
 * `PUT /api/requests/:id/project` com a leitura dupla: a conversa do `agents.db` (o id dela ou o de um turno) muda o
 * `projectId` dela; qualquer outro id segue para o caso de uso antigo. So conversa de chat (do assistente ou local) tem
 * projeto: o id de uma execucao avulsa (voz, edicao, alimento) responde o mesmo 404 do antigo para o que nao e chat.
 */
export class DualReadSetConversationProject {
  constructor(
    private readonly legacy: Pick<SetConversationProjectUseCase, "execute">,
    private readonly targets: Pick<RequestTargets, "resolve">,
    private readonly runtime: ConversationRuntimeClient,
    private readonly projects: Pick<ProjectQuery, "list">,
  ) {}

  async execute(input: { conversationId: string; project: string }, actor: AuthenticatedUser): Promise<ConversationProjectResult> {
    const target = await this.targets.resolve(actor.userId, input.conversationId);
    if (!target) return this.legacy.execute(input, actor);
    if (target.kind !== "conversation") throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    const project = chooseProject(await this.projects.list(actor.userId), input.project);
    if ("moved" in project) return project;
    if (!(await this.runtime.updateConversation(actor.userId, target.conversation.id, { projectId: project.id }))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { moved: true, project, message: movedMessage(project) };
  }
}
