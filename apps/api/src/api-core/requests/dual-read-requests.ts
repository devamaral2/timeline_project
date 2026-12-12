import type { RequestDto } from "@repo/contracts";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { AgentRuntimeClient } from "../agent-runs/agent-runtime-client";
import {
  DEFAULT_REQUEST_LIST_LIMIT, getRequestDualRead, listRequestsDualRead, RequestReadModel, type CompatRun, type RequestAppData,
  type RequestSource,
} from "./compat";
import type { LegacyRequests } from "./legacy-requests";
import { type RequestTarget, RequestTargets } from "./request-targets";

export const FOOD_CANCEL_CONFLICT = "Delete the food artifact to stop its generation";
export const LOCAL_CANCEL_CONFLICT = "A local chat turn is cancelled on the desktop only; the API does not run it";

/**
 * As rotas por id de `/api/requests` com a leitura dupla (S22a do plano da #352): o `agents.db` primeiro, o armazenamento
 * antigo para o id que ele nao conhece. `view`, `list` e `cancel` tem a forma de `RequestOperations`, entao as rotas que ja
 * existiam so trocam o que recebem.
 *
 * Qual dos dois responde a um id: se o `agents.db` tem uma conversa ou uma execucao de pedido do usuario com ele, e dele
 * (o id de um turno devolve a conversa inteira, ver `RequestTargets`); senao o armazenamento antigo decide, inclusive o 404.
 * A criacao ainda cria pedidos antigos: so a S22b a vira.
 */
export class DualReadRequests {
  private readonly readModel: RequestReadModel;

  constructor(
    private readonly source: RequestSource,
    app: RequestAppData,
    private readonly legacy: LegacyRequests,
    private readonly runtime: Pick<AgentRuntimeClient, "cancelRun">,
    private readonly targets: RequestTargets = new RequestTargets(source),
  ) {
    this.readModel = new RequestReadModel(source, app);
  }

  /** O pedido pelo id; quem nao e do usuario e quem nao existe respondem o mesmo 404. */
  async view(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    const request = await getRequestDualRead(this.readModel, this.legacy, actor.userId, id);
    if (!request) throw new NotFoundError("Request not found");
    return request;
  }

  /** Os pedidos dos dois armazenamentos, do mais novo para o mais antigo, sem o rastro de cada um. */
  list(actor: AuthenticatedUser, limit = DEFAULT_REQUEST_LIST_LIMIT): Promise<RequestDto[]> {
    return listRequestsDualRead(this.readModel, this.legacy, actor.userId, limit);
  }

  /**
   * Cancela o que o agente ainda nao terminou: o turno aberto mais antigo da conversa (os que esperam atras dele seguem),
   * ou a execucao avulsa. O worker cumpre o pedido na proxima consulta (D10): ate la o pedido segue `running` com o
   * progresso "Cancelando". Sem nada aberto, nada muda e o pedido volta como esta. 409: o alimento (apague o artefato) e o
   * turno da conversa local (so o desktop cancela). A execucao agendada se cancela como um pedido; a tarefa agendada em si
   * nao e um id de pedido do `agents.db` (S26).
   */
  async cancel(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    const target = await this.targets.resolve(actor.userId, id);
    if (!target) return this.legacy.cancel(id, actor);
    const runId = await this.openRunOf(actor.userId, target);
    if (runId) await this.runtime.cancelRun(actor.userId, runId);
    return this.view(id, actor);
  }

  private async openRunOf(userId: string, target: RequestTarget): Promise<string | undefined> {
    if (target.kind === "conversation" && target.conversation.kind === "local") throw new ConflictError(LOCAL_CANCEL_CONFLICT);
    const run = target.run;
    if (run) {
      if (run.kind === "local-chat-turn") throw new ConflictError(LOCAL_CANCEL_CONFLICT);
      if (run.kind === "food-generation") throw new ConflictError(FOOD_CANCEL_CONFLICT);
      return isRunning(run) ? run.id : undefined;
    }
    // O id da conversa (`target.run` ausente): o turno aberto mais antigo, como o antigo cancelava o que estava em andamento.
    if (target.kind !== "conversation") return undefined;
    const turns = await this.source.turnsOf(userId, target.conversation.id);
    return turns.find(isRunning)?.id;
  }
}

/** A execucao ainda nao terminou (o job esta na fila ou rodando); `waiting` e o pedido esperando a pessoa, nao trabalho. */
const isRunning = (run: Pick<CompatRun, "status">): boolean => run.status === "queued" || run.status === "running";
