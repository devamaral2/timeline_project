import { NotFoundError } from "../../common/http-errors";
import { isChatKind, type ProjectRef } from "../../domain";
import type { ProjectQuery } from "../../domain/ports";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { RequestStore } from "../../api-core/requests/request-store";

/** O que a ferramenta devolve ao agente: o fato e a frase pronta, para ele so repetir. */
export type ConversationProjectResult =
  | { moved: true; project: ProjectRef; message: string }
  | { moved: false; projects: ProjectRef[]; message: string };

/** Caixa, acento, espacos e o prefixo "projeto" nao diferenciam o que a pessoa disse do nome do projeto. */
function normalized(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase().replace(/^projeto\s+/, "");
}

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
    const wanted = normalized(input.project);
    const project = catalog.find((candidate) => candidate.id === input.project.trim())
      ?? catalog.find((candidate) => normalized(candidate.name) === wanted);
    if (!project) {
      return {
        moved: false,
        projects: catalog,
        message: `Não encontrei o projeto "${input.project.trim()}". Os projetos que existem: ${catalog.map((candidate) => candidate.name).join(", ")}.`,
      };
    }
    if (!(await this.requests.setProject(conversation.id, actor.userId, project))) {
      throw new NotFoundError(`Conversation not found: ${input.conversationId}`);
    }
    return { moved: true, project, message: `A conversa está no projeto ${project.name}.` };
  }
}
