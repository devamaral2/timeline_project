import { randomUUID } from "node:crypto";
import type { AnswerToInput, ModelSelection, RequestDto, StartModelRequestInput, StartRequestInput } from "@repo/contracts";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { agentRunMetaSchema } from "@repo/contracts/schemas";
import { ProjectNotFoundError, type ProjectQuery } from "@repo/domain";
import { ForbiddenError, HttpError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { refusedByRole } from "./free-limit";
import type { AgentRuntimeClient, ChatTurnInput } from "../agent-runs/agent-runtime-client";
import { InvalidInputError } from "../agent/errors/agent.errors";
import { readMeta } from "./compat";
import type { RequestTargets } from "./request-targets";
import type { ReserveUsage } from "@repo/agents/catalog";

/** O pedido completo de uma conversa, como `GET /api/requests/:id` o devolve. */
export type RequestViewer = (userId: string, id: string) => Promise<RequestDto>;

/**
 * A escolha que um pedido por passos guarda. O Claude Code da assinatura so conversa (ADR 0037): os passos rodam no modelo
 * do servidor, e o pedido nao guarda essa escolha (o despacho nao entrega a configuracao a ele e a resposta nao diz que foi ele).
 */
function stepsModel(selection: ModelSelection | undefined): ModelSelection | undefined {
  return selection?.provider === "claude_code" ? undefined : selection;
}

interface ChatMessage {
  userId: string;
  text: string;
  route: "steps" | "model";
  context?: StartRequestInput["context"];
  sessionId?: string;
  clientMessageId?: string;
  answerTo?: AnswerToInput;
  model?: ModelSelection;
  projectId?: string;
}

/**
 * A criacao dos pedidos de chat (`POST /api/requests` e `POST /api/requests/model`) sobre o runtime dos agentes (S20 do
 * plano da #352): a mensagem vira um turno `chat-turn` de uma conversa do `agents.db`, que o worker pega. Sem `sessionId`
 * nasce a conversa (titulo vazio: o passo do titulo a nomeia); com o id de uma conversa do usuario, e o proximo turno dela,
 * e os turnos dela rodam um por vez, na ordem (a mensagem com um turno aberto so entra na fila). O `clientMessageId` e a
 * identidade do turno: reenviar devolve o pedido ja aceito. Quem confere se o provedor e o modelo escolhidos valem neste
 * catalogo e a rota, antes daqui.
 */
export class StartChatRequests {
  constructor(
    private readonly runtime: Pick<AgentRuntimeClient, "createConversationTurn">,
    private readonly targets: Pick<RequestTargets, "resolve" | "hasTurn">,
    private readonly projects: Pick<ProjectQuery, "find">,
    private readonly view: RequestViewer,
    private readonly reserve: ReserveUsage,
  ) {}

  /** `POST /api/requests`: a mensagem do chat, que a roteadora do worker desdobra em passos. Devolve o id da conversa. */
  async start(input: StartRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    return this.open({ ...input, route: "steps", model: stepsModel(input.model) }, actor);
  }

  /**
   * `POST /api/requests/model`: a mensagem vai ao modelo escolhido (ADR 0019), que passa a valer na conversa. Com a escolha
   * do Claude Code, so o dono da maquina (`owner`) fala com ele. Devolve o pedido (a conversa) como a leitura o mostra.
   */
  async startModel(input: StartModelRequestInput, actor: AuthenticatedUser, owner?: string): Promise<RequestDto> {
    if (input.userId !== actor.userId || (owner !== undefined && actor.userId !== owner)) throw new ForbiddenError();
    const id = await this.open({ ...input, route: "model" }, actor);
    return this.view(actor.userId, id);
  }

  private async open(message: ChatMessage, actor: AuthenticatedUser): Promise<string> {
    const { userId } = actor;
    if (message.projectId !== undefined && !(await this.projects.find(userId, message.projectId))) throw new ProjectNotFoundError();
    const session = await this.sessionOf(message.sessionId, userId);
    const text = message.answerTo ? await this.optionText(userId, session.conversationId, message.answerTo, message.clientMessageId) : message.text;
    // Quem troca o modelo numa conversa troca dali em diante; o padrao da pessoa nao muda (spec #434).
    const model = message.model ?? session.model;
    const switched = session.conversationId !== undefined && message.model !== undefined;
    const payload = chatTurnPayload({ ...message, text, ...(model ? { model } : {}) });
    // Quem paga e com que modelo (spec #436): a vaga gratis e tomada na mesma transacao que cria o turno, antes de qualquer modelo.
    const usage = await this.reserve({ userId, model, claudeCode: message.route === "model" && model?.provider === "claude_code", admin: actor.admin === true }).catch(
      (error: unknown) => {
        throw refusedByRole(error);
      },
    );
    const turn = await this.runtime.createConversationTurn({
      userId,
      ...(session.conversationId ? { conversationId: session.conversationId } : {}),
      turnId: message.clientMessageId ?? randomUUID(),
      ...(message.clientMessageId ? { conversationKey: message.clientMessageId } : {}),
      ...(switched ? { conversationMeta: { model } } : {}),
      ...(session.conversationId ? {} : { conversationMeta: { ...(model ? { model } : {}), ...(session.sourceRunId ? { sessionId: session.sourceRunId } : {}) } }),
      ...(message.projectId ? { projectId: message.projectId } : {}),
      payload,
      usage,
    });
    // A conversa pode ter sido apagada entre a conferencia e a gravacao.
    if (!turn) throw new NotFoundError("Session not found");
    return turn.conversationId;
  }

  /**
   * O texto da opcao tocada de uma pergunta do Roteador (spec #509). A referencia tem de ser daquela pergunta, daquela conversa
   * e daquela pessoa, e a pergunta ainda tem de esperar resposta; o reenvio da mesma mensagem passa, porque o turno ja existe.
   */
  private async optionText(userId: string, conversationId: string | undefined, answerTo: AnswerToInput, clientMessageId: string | undefined): Promise<string> {
    if (!conversationId) throw new InvalidInputError("answerTo needs the sessionId of the conversation that asked");
    const asked = await this.targets.resolve(userId, answerTo.runId);
    const run = asked?.kind === "conversation" && asked.conversation.id === conversationId ? asked.run : undefined;
    const question = agentRunMetaSchema.shape.askUser.safeParse(run?.meta.askUser);
    const option = question.success ? question.data?.options?.find((candidate) => candidate.id === answerTo.optionId) : undefined;
    if (!run || !option) throw new NotFoundError("Question not found");
    const waiting = run.status === "awaiting_user" || (clientMessageId !== undefined && (await this.targets.hasTurn(userId, conversationId, clientMessageId)));
    if (!waiting) throw new HttpError(409, "Essa pergunta já foi respondida.");
    return option.text;
  }

  /**
   * De onde o turno vem: a conversa do usuario que a sessao nomeia (o id dela, ou o de um turno dela); a execucao avulsa
   * (voz, edicao) abre uma conversa nova ligada a ela; qualquer outra coisa nao existe para quem pede.
   */
  private async sessionOf(sessionId: string | undefined, userId: string): Promise<{ conversationId?: string; model?: ModelSelection; sourceRunId?: string }> {
    if (sessionId === undefined) return {};
    const target = await this.targets.resolve(userId, sessionId);
    if (!target) throw new NotFoundError("Session not found");
    if (target.kind === "run") return { sourceRunId: target.run.id };
    if (target.conversation.kind !== "chat") throw new NotFoundError("Session not found");
    const { model } = readMeta(target.conversation.meta);
    return { conversationId: target.conversation.id, ...(model ? { model } : {}) };
  }

  private assertSelf(userId: string, actor: AuthenticatedUser): void {
    if (userId !== actor.userId) throw new ForbiddenError("Sem permissão para acessar os dados deste usuário");
  }
}

/** O payload do turno, conferido contra o contrato que o worker le (um campo a mais faria a execucao falhar sem nova tentativa). */
function chatTurnPayload(message: ChatMessage): ChatTurnInput {
  const candidate = {
    text: message.text,
    route: message.route,
    ...(message.context ? { context: message.context } : {}),
    ...(message.model ? { model: message.model } : {}),
    ...(message.answerTo ? { answerTo: message.answerTo } : {}),
  };
  const parsed = parseAgentRunPayload("chat-turn", candidate);
  if (!parsed?.success) throw new InvalidInputError("The message is not a valid chat turn");
  return parsed.data as ChatTurnInput;
}
