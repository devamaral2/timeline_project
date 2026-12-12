import { NotFoundError } from "../../common/http-errors";
import { findProjectByName, isChatKind, type ProjectRef } from "@repo/domain";
import type { ProjectQuery } from "@repo/domain";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { RequestStore } from "../../api-core/requests/request-store";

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
 * A conversa nasce no projeto `diario` e so passa a outro quando a pessoa pede no chat (ADR 0026). O agente entende
 * o pedido e chama isto com o que a pessoa disse; o servidor acha o projeto entre os dela. Um nome que nao existe nao
 * muda nada: a resposta lista os que existem.
 */
export class SetConversationProjectUseCase {
  constructor(
    private readonly requests: Pick<RequestStore, "find" | "setProject">,
    private readonly projects: Pick<ProjectQuery, "list">,
  ) {}

  async execute(input: { conversationId: string; project: string }, actor: AuthenticatedUser): Promise<ConversationProjectResult> {
    const conversation = await this.requests.find(input.conversationId);
    if (conversation?.userId !== actor.userId || !isChatKind(conversation.kind)) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    const catalog = await this.projects.list(actor.userId);
    const project = chooseProject(catalog, input.project);
    if ("moved" in project) return project;
    if (!(await this.requests.setProject(conversation.id, actor.userId, project))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { moved: true, project, message: movedMessage(project) };
  }
}
