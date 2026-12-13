import type { CancelAgentRunResultDto } from "@repo/contracts";
import type { AgentRuntimeClient } from "../../api-core/agent-runs/agent-runtime-client";
import { FOOD_CANCEL_CONFLICT, LOCAL_CANCEL_CONFLICT } from "../../api-core/requests/agent-requests";
import { TRANSCRIPTION_FORMAT_RUN_KIND, TRANSCRIPTION_RUN_KIND } from "../../api-core/transcription/transcription-runs";
import { ConflictError, NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { CancelTranscriptionUseCase } from "../request-transcription/cancel-transcription.usecase";

export const FORMAT_CANCEL_CONFLICT = "The formatting follows the transcription request: cancel the request instead";
export const AWAITING_USER_CANCEL_CONFLICT = "The agent run waits for the user's answer: nothing runs, so there is nothing to cancel";

/**
 * Pede o cancelamento. A execucao que ainda espera para na hora; a que roda no worker, outro processo, para quando o worker
 * ve o pedido na consulta do cancelamento (2 s por padrao), e a resposta diz a espera de pior caso (`maxLatencyMs`).
 *
 * Cada tipo segue a regra que `POST /api/requests/:id/cancel` ja tem: o alimento e o turno da conversa local respondem 409
 * (apague o artefato; so o desktop cancela), o pedido de transcricao acerta o documento e a Leitura diaria antes de a
 * execucao sair da fila, e a formatacao dele responde 409 (cancela-se o pedido).
 */
export class CancelAgentRunUseCase {
  constructor(
    private readonly runtime: AgentRuntimeClient,
    private readonly transcription: Pick<CancelTranscriptionUseCase, "execute">,
  ) {}

  async execute(runId: string, actor: AuthenticatedUser): Promise<CancelAgentRunResultDto> {
    const run = await this.runtime.getRun(actor.userId, runId);
    if (!run) throw new NotFoundError("Agent run not found");
    // Aguardando resposta (ADR 0046) nao e fila nem rodando: nenhum worker a conduz, entao nao ha o que parar.
    if (run.status === "awaiting_user") throw new ConflictError(AWAITING_USER_CANCEL_CONFLICT);
    if (run.kind === "food-generation") throw new ConflictError(FOOD_CANCEL_CONFLICT);
    if (run.kind === "local-chat-turn") throw new ConflictError(LOCAL_CANCEL_CONFLICT);
    if (run.kind === TRANSCRIPTION_FORMAT_RUN_KIND) throw new ConflictError(FORMAT_CANCEL_CONFLICT);
    if (run.kind === TRANSCRIPTION_RUN_KIND && (await this.transcription.execute(runId, actor))) {
      return { outcome: "cancelled", maxLatencyMs: 0 };
    }
    const result = await this.runtime.cancelRun(actor.userId, runId);
    if (!result) throw new NotFoundError("Agent run not found");
    return result;
  }
}
