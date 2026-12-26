import { isOpenAgentRun, type RequestDto } from "@repo/contracts";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { AgentRuntimeClient } from "../agent-runs/agent-runtime-client";
import {
  DEFAULT_REQUEST_LIST_LIMIT, RequestReadModel, type CompatRun, type RequestAppData, type RequestSource,
} from "./compat";
import { type RemoteTurnStopper, noRemoteTurnStopper } from "./remote-turn-stopper";
import { type RequestTarget, RequestTargets } from "./request-targets";

export const FOOD_CANCEL_CONFLICT = "Delete the food artifact to stop its generation";
export const LOCAL_CANCEL_CONFLICT = "A local chat turn is cancelled on the desktop only; the API does not run it";

/**
 * As rotas por id de `/api/requests`, sobre o `agents.db` (a conversa e a execucao avulsa de pedido do usuario): ler,
 * listar e cancelar. O id de um turno devolve a conversa inteira (ver `RequestTargets`); quem nao e do usuario e quem nao
 * existe respondem o mesmo 404.
 */
export class AgentRequests {
  private readonly readModel: RequestReadModel;

  constructor(
    private readonly source: RequestSource,
    app: RequestAppData,
    private readonly runtime: Pick<AgentRuntimeClient, "cancelRun">,
    private readonly targets: RequestTargets = new RequestTargets(source),
    private readonly remoteTurns: RemoteTurnStopper = noRemoteTurnStopper,
  ) {
    this.readModel = new RequestReadModel(source, app);
  }

  /** O pedido pelo id; quem nao e do usuario e quem nao existe respondem o mesmo 404. */
  async view(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    const lookup = await this.readModel.get(actor.userId, id);
    if (!lookup.found) throw new NotFoundError("Request not found");
    return lookup.request;
  }

  /** Os pedidos do usuario, do mais novo para o mais antigo, sem o rastro de cada um. */
  list(actor: AuthenticatedUser, limit = DEFAULT_REQUEST_LIST_LIMIT): Promise<RequestDto[]> {
    return this.readModel.list(actor.userId, { limit });
  }

  /**
   * Cancela o que o agente ainda nao terminou: o turno aberto mais antigo da conversa (os que esperam atras dele seguem),
   * ou a execucao avulsa. O worker cumpre o pedido na proxima consulta (D10): ate la o pedido segue `running` com o
   * progresso "Cancelando". Sem nada aberto, nada muda e o pedido volta como esta. 409: o alimento (apague o artefato) e o
   * turno da conversa local (so o desktop cancela), salvo o turno de um modelo do computador que o web pediu: esse a API fecha na
   * hora e manda a ordem de parar ao computador (ADR 0093). A execucao agendada se cancela como um pedido; a tarefa agendada em si
   * nao e um id de pedido do `agents.db` (S26). `runCancelled` recebe a execucao que o pedido cancelou (ADR 0087).
   */
  async cancel(id: string, actor: AuthenticatedUser, runCancelled: (runId: string) => void = () => {}): Promise<RequestDto> {
    const target = await this.targets.resolve(actor.userId, id);
    if (!target) throw new NotFoundError("Request not found");
    if (target.kind === "conversation" && target.conversation.kind === "local") {
      if ((await this.remoteTurns.stop(actor.userId, target.conversation.id)) === "not_remote") throw new ConflictError(LOCAL_CANCEL_CONFLICT);
      return this.view(id, actor);
    }
    const runId = await this.openRunOf(actor.userId, target);
    const cancelled = runId ? await this.runtime.cancelRun(actor.userId, runId) : undefined;
    if (runId && cancelled && cancelled.outcome !== "finished") runCancelled(runId);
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
const isRunning = (run: Pick<CompatRun, "status">): boolean => isOpenAgentRun(run.status);
