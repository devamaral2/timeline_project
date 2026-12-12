import type { ModelSelection, RequestDto, StartEditRequestInput, StartHermesRequestInput, StartModelRequestInput, StartRequestInput, StartVoiceRequestInput } from "@repo/contracts";
import { BadRequestError, ForbiddenError, NotFoundError } from "../../../common/http-errors";
import type { AuthenticatedUser } from "../../../http/request-identity/authenticated-user";
import type { RequestOperations } from "../request-operations";
import { parseFallbackCommand, REQUEST_JOBS } from "../request-steps";
import type { RequestStore } from "../request-store";

/**
 * O que as rotas de criacao faziam sobre a fila antiga do app.db, so para os testes da maquina antiga (despacho, passos,
 * Hermes, modo modelo, cancelamento) montarem os pedidos que ela ainda termina. Nenhuma rota usa isto desde o corte da S22b
 * (#352): a criacao e do `agents.db`. A S28 apaga a maquina antiga e este arquivo junto.
 */
export class LegacyRequestStarts {
  constructor(
    private readonly store: RequestStore,
    private readonly operations: Pick<RequestOperations, "view">,
  ) {}

  async start(input: StartRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    await this.assertSession(input.sessionId, actor);
    const forced = parseFallbackCommand(input.text);
    const model = stepsModel(input.model);
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: "steps", text: forced ?? input.text, context: input.context,
      sessionId: input.sessionId, clientMessageId: input.clientMessageId, job: REQUEST_JOBS.dispatch,
      ...(forced ? { forceFallback: true } : {}),
      ...(model ? { model } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return requestId;
  }

  async startEdit(input: StartEditRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    const model = stepsModel(input.model);
    const { requestId } = await this.store.start({
      userId: input.userId, route: "steps", text: input.text,
      context: { screen: "detail", entityId: input.entityId },
      target: { entityType: input.entityType, entityId: input.entityId },
      job: REQUEST_JOBS.editTarget,
      ...(model ? { model } : {}),
    });
    return requestId;
  }

  async startHermes(input: StartHermesRequestInput, actor: AuthenticatedUser): Promise<RequestDto> {
    if (input.userId !== actor.userId) throw new ForbiddenError();
    await this.assertSession(input.sessionId, actor);
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: "hermes", text: input.text, sessionId: input.sessionId,
      clientMessageId: input.clientMessageId, job: REQUEST_JOBS.hermes,
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return this.operations.view(requestId, actor);
  }

  async startModel(input: StartModelRequestInput, actor: AuthenticatedUser): Promise<RequestDto> {
    if (input.userId !== actor.userId) throw new ForbiddenError();
    await this.assertSession(input.sessionId, actor);
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: "model", text: input.text, sessionId: input.sessionId,
      clientMessageId: input.clientMessageId, model: input.model, job: REQUEST_JOBS.model,
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return this.operations.view(requestId, actor);
  }

  async startVoice(input: StartVoiceRequestInput, actor: AuthenticatedUser): Promise<string> {
    const { requestId } = await this.store.start({
      userId: actor.userId, route: "voice", text: input.transcript,
      clientMessageId: input.clientMessageId, job: REQUEST_JOBS.voice,
    });
    return requestId;
  }

  private assertSelf(userId: string, actor: AuthenticatedUser): void {
    if (userId !== actor.userId) throw new ForbiddenError("Sem permissão para acessar os dados deste usuário");
  }

  private async assertSession(sessionId: string | undefined, actor: AuthenticatedUser): Promise<void> {
    if (!sessionId) return;
    const first = await this.store.find(sessionId);
    if (!first || first.userId !== actor.userId) throw new NotFoundError("Session not found");
    if (first.sessionId) throw new BadRequestError("sessionId must be the first request of the session");
  }
}

/** O Claude Code da assinatura so conversa (ADR 0037): os passos rodam no modelo do servidor e nao guardam essa escolha. */
function stepsModel(selection: ModelSelection | undefined): ModelSelection | undefined {
  return selection?.provider === "claude_code" ? undefined : selection;
}
