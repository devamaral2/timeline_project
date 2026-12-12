import { findProjectByName, type ProjectQuery, type ProjectRef } from "@repo/domain";
import type { ConversationRuntimeClient } from "../../api-core/agent-runs/conversation-runtime-client";
import type { RequestTargets } from "../../api-core/requests/request-targets";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/** O que a ferramenta devolve ao agente: o fato e a frase pronta, para ele so repetir. */
export type ConversationProjectResult =
  | { moved: true; project: ProjectRef; message: string }
  | { moved: false; projects: ProjectRef[]; message: string };

/**
 * O projeto que a pessoa disse entre os dela (o id ou o nome, sem ligar para caixa nem acento), ou o `moved: false` com os
 * que existem. Quem acha o projeto confere tambem que ele e do usuario: o catalogo e dele.
 */
export function chooseProject(catalog: ProjectRef[], said: string): ProjectRef | Extract<ConversationProjectResult, { moved: false }> {
  const project = catalog.find((candidate) => candidate.id === said.trim()) ?? findProjectByName(catalog, said);
  if (project) return project;
  return {
    moved: false,
    projects: catalog,
    message: `Não encontrei o projeto "${said.trim()}". Os projetos que existem: ${catalog.map((candidate) => candidate.name).join(", ")}.`,
  };
}

export const movedMessage = (project: ProjectRef): string => `A conversa está no projeto ${project.name}.`;

/**
 * `PUT /api/requests/:id/project`: a conversa do `agents.db` (o id dela ou o de um turno) muda o `projectId` dela. A conversa
 * nasce no projeto `diario` e so passa a outro quando a pessoa pede no chat (ADR 0026); o servidor acha o projeto entre os
 * dela, e um nome que nao existe nao muda nada: a resposta lista os que existem. So conversa de chat (do assistente ou
 * local) tem projeto: o id de uma execucao avulsa (voz, edicao, alimento) responde o mesmo 404 do que nao existe.
 */
export class SetConversationProjectUseCase {
  constructor(
    private readonly targets: Pick<RequestTargets, "resolve">,
    private readonly runtime: Pick<ConversationRuntimeClient, "updateConversation">,
    private readonly projects: Pick<ProjectQuery, "list">,
  ) {}

  async execute(input: { conversationId: string; project: string }, actor: AuthenticatedUser): Promise<ConversationProjectResult> {
    const target = await this.targets.resolve(actor.userId, input.conversationId);
    if (target?.kind !== "conversation") throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    const project = chooseProject(await this.projects.list(actor.userId), input.project);
    if ("moved" in project) return project;
    if (!(await this.runtime.updateConversation(actor.userId, target.conversation.id, { projectId: project.id }))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { moved: true, project, message: movedMessage(project) };
  }
}
