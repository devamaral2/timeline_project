import { type AgentRunDto, isOpenAgentRun, type TaskSituation } from "@repo/contracts";
import { toAgentRunDto } from "../../api-core/agent-runs/agent-run.dto";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { taskSituationOfThread, type ThreadsService, threadSituationOf } from "../../api-core/threads/threads.service";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * Compatibilidade (ADR 0045): a revisao do usuario sobre a execucao que terminou (Para revisar, Guardada, Revisada) vale para a
 * THREAD dela, que e quem guarda a decisao (`PUT /api/threads/:threadId/situation`): Para revisar e Aguardando revisao, Guardada
 * e Reservados, Revisada limpa a situacao. Qualquer das tres vale a partir de qualquer uma; vale a ultima gravacao. So a
 * execucao que acabou aceita: uma aberta e 409. Inexistente e de outro usuario respondem igual (404). A resposta traz a situacao
 * da thread na linguagem antiga em `meta.situation`; ela nao fica gravada na execucao.
 */
export class SetAgentRunSituationUseCase {
  constructor(
    private readonly runtime: Pick<AgentRuntimeClient, "getRun">,
    private readonly threads: Pick<ThreadsService, "writeSituation">,
  ) {}

  async execute(input: { runId: string; situation: TaskSituation }, actor: AuthenticatedUser): Promise<AgentRunDto> {
    const run = await this.runtime.getRun(actor.userId, input.runId);
    if (!run) throw new NotFoundError("Agent run not found");
    // So a que o worker ainda conduz recusa; a que aguarda resposta aceita, porque a decisao e da thread (ADR 0046).
    if (isOpenAgentRun(run.status)) throw new ConflictError("The agent run is still open and takes no situation yet");
    const thread = await this.threads.writeSituation(actor.userId, run.threadId, threadSituationOf(input.situation));
    const dto = toAgentRunDto(run);
    return { ...dto, meta: { ...dto.meta, situation: taskSituationOfThread(thread.situation) } };
  }
}
