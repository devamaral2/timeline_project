import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ConversationProjectResult, SetConversationProjectUseCase } from "./set-conversation-project.usecase";

export const setConversationProjectOperation = {
  method: "PUT",
  path: "/api/requests/:requestId/project",
  status: 200,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/** O que a pessoa disse: o nome do projeto (ou o id), como ela falou. O servidor acha o projeto entre os dela. */
export const setConversationProjectBody = z.strictObject({ project: z.string().trim().min(1).max(200) });

const projectRef = z.object({ id: z.string(), name: z.string(), personal: z.boolean() });

/** A resposta: se mudou, o projeto que ficou ou os que existem; `message` e a frase pronta para o agente repetir. */
export const conversationProjectResultSchema = z.union([
  z.object({ moved: z.literal(true), project: projectRef, message: z.string() }),
  z.object({ moved: z.literal(false), projects: z.array(projectRef), message: z.string() }),
]);

/**
 * `PUT /api/requests/:requestId/project`: a conversa passa para o projeto que a pessoa pediu no chat. Um nome que nao
 * existe responde 200 com `moved: false` e a lista dos projetos, para o agente dizer quais existem.
 */
export function setConversationProjectRoute(setProject: Pick<SetConversationProjectUseCase, "execute">): ApiRoute {
  return {
    ...setConversationProjectOperation,
    handler: async ({ params, body, actor }): Promise<ConversationProjectResult> => {
      const parsed = setConversationProjectBody.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return setProject.execute({ conversationId: params.requestId as string, project: parsed.data.project }, actor);
    },
  };
}
