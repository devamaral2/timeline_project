import { type AgentRunStatus, isOpenAgentRun, type AgentRunUpdateDto, type AgentRunUpdatesPageDto } from "@repo/contracts";
import { NotFoundError } from "../../common/http-errors";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { toAgentRunUpdateDto } from "./agent-run.dto";
import type { AgentRuntimeClient } from "./agent-runtime-client";

/** O que o stream entrega: uma atualizacao, ou um sinal de vida quando nada mudou faz um tempo. */
export type AgentRunStreamItem = { update: AgentRunUpdateDto } | { keepAlive: true };

export interface AgentRunUpdatesOptions {
  /** De quanto em quanto tempo o stream olha o log de uma execucao que ainda anda. */
  pollMs?: number;
  /** Sem atualizacao nova por tanto tempo, o stream manda um sinal de vida (para proxies e o timeout ocioso). */
  keepAliveMs?: number;
}

export const DEFAULT_UPDATES_POLL_MS = 250;
export const DEFAULT_KEEP_ALIVE_MS = 15_000;
const PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;

/**
 * Nao ha mais o que acrescentar ao log: a execucao acabou, ou parou numa pergunta (`awaiting_user`, ADR 0046), caso em que a
 * resposta da pessoa abre a execucao seguinte, com o seu proprio log. So `queued` e `running` seguem escrevendo.
 */
const isSettled = (status: AgentRunStatus): boolean => !isOpenAgentRun(status);

/**
 * As atualizacoes de uma execucao, lidas por cursor (`seq` maior que o ultimo visto): em paginas (`page`) ou como um stream
 * que segue a execucao ate ela acabar (`stream`). Quem reconecta com o cursor recebe, de uma vez, tudo o que perdeu: o log
 * do `agents.db` guarda tudo, entao nao ha broker nem porta extra no worker.
 */
export class AgentRunUpdatesUseCase {
  private readonly pollMs: number;
  private readonly keepAliveMs: number;

  constructor(
    private readonly runtime: AgentRuntimeClient,
    options: AgentRunUpdatesOptions = {},
  ) {
    this.pollMs = options.pollMs ?? DEFAULT_UPDATES_POLL_MS;
    this.keepAliveMs = options.keepAliveMs ?? DEFAULT_KEEP_ALIVE_MS;
  }

  /** Uma pagina depois do cursor. `finished`: a execucao acabou e a pagina chegou ao fim do log. */
  async page(runId: string, after: number, limit: number | undefined, actor: AuthenticatedUser): Promise<AgentRunUpdatesPageDto> {
    const run = await this.runtime.getRun(actor.userId, runId);
    if (!run) throw new NotFoundError("Agent run not found");
    // O estado antes da leitura: se ja era final, tudo o que o log tem esta no que a leitura devolve.
    const settled = isSettled(run.status);
    const read = await this.runtime.readUpdates(actor.userId, runId, after, Math.min(limit ?? PAGE_SIZE, MAX_PAGE_SIZE));
    return { items: read.updates.map(toAgentRunUpdateDto), cursor: read.cursor, finished: settled && read.drained };
  }

  /**
   * Abre o stream depois do cursor. Confere a execucao antes (404 e erro comum, ainda com cabecalhos por mandar) e devolve
   * `undefined` quando a execucao ja acabou e nao ha o que reenviar: o cliente recebe 204 e nao reconecta.
   */
  async open(
    runId: string,
    after: number,
    actor: AuthenticatedUser,
    signal: AbortSignal,
  ): Promise<AsyncIterable<AgentRunStreamItem> | undefined> {
    const run = await this.runtime.getRun(actor.userId, runId);
    if (!run) throw new NotFoundError("Agent run not found");
    if (isSettled(run.status)) {
      const read = await this.runtime.readUpdates(actor.userId, runId, after, 1);
      if (read.cursor === after) return undefined;
    }
    return this.follow(runId, after, actor, signal);
  }

  private async *follow(runId: string, after: number, actor: AuthenticatedUser, signal: AbortSignal): AsyncGenerator<AgentRunStreamItem> {
    let cursor = after;
    let quietSince = Date.now();
    while (!signal.aborted) {
      // O estado antes da leitura: uma execucao ja final cujo log a leitura esvaziou nao tem mais nada a entregar.
      const run = await this.runtime.getRun(actor.userId, runId);
      if (!run) return;
      const settled = isSettled(run.status);
      const read = await this.runtime.readUpdates(actor.userId, runId, cursor, PAGE_SIZE);
      cursor = read.cursor;
      for (const update of read.updates) {
        yield { update: toAgentRunUpdateDto(update) };
        quietSince = Date.now();
      }
      if (!read.drained) continue;
      if (settled) return;
      if (Date.now() - quietSince >= this.keepAliveMs) {
        yield { keepAlive: true };
        quietSince = Date.now();
      }
      await sleep(this.pollMs, signal);
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
