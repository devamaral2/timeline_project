import type { TokenUsage } from "../../../api-core/agent/gateways/structured-completion.gateway";
import type { ModelSelection, RequestQueryResult } from "@repo/contracts";
import type {
  DispatchRecord,
  LinkRecord,
  NewEntity,
  NewRequest,
  NewStep,
  PriorTurn,
  RequestEntityRecord,
  RequestOutcome,
  RequestRecord,
  RequestStore,
  RequestTurn,
  StepRecord,
  StepEvent,
  StepThought,
  TurnRef,
} from "../../../api-core/requests/request-store";
import type { ProjectRef, ReviewChoice, Situation } from "../../../domain";
import type { Db } from "@repo/sqlite";
import { cancelRequest, closeRequest, completeVoice } from "./request-store/request-close";
import { beginSteps, handToHermes, handToModel, markRunning, markStarting, setMayHaveActed } from "./request-store/request-dispatch";
import { readEntities } from "./request-store/request-entities";
import { findRequest, listRequests, priorTurnsOf, readSteps, sessionTurnsOf, turnsOfRequest } from "./request-store/request-reads";
import { retitle, setClaudeSession, setProject, setReviewChoice } from "./request-store/request-settings";
import { startNextTurn, startRequest } from "./request-store/request-start";
import { inTransaction } from "./request-store/request-sql";
import { previousTurnAwaitsReply } from "./request-store/request-turns";
import {
  failStep, markFinalized, markStepRunning, recordQueryResult, recordStepAnswer, recordStepEntities, recordStepEvent, recordStepSuccess, recordThought, recordUsage,
} from "./request-store/request-step-results";

// A fachada: quem importa o store, os titulos ou a chave de idempotencia continua importando daqui.
export { REQUEST_IDEMPOTENCY_SCOPE } from "./request-store/request-start";
export { chatRequestTitleOf, requestTitleOf } from "./request-store/request-titles";

/**
 * O pedido e os passos como tarefas de agente (ADR 0013). O que se acrescenta a eles sao entradas, o que um
 * passo tocou sao relacoes partindo dele, e os jobs entram sempre na mesma transacao que o estado. Cada metodo
 * delega a um modulo de `request-store/`, que tem uma razao de mudar so.
 */
export class SqliteRequestStore implements RequestStore {
  constructor(
    private readonly database: Db,
    /** O relogio do agendamento (ADR 0036): a nova tentativa de uma execucao conta dele. */
    private readonly clock: () => Date = () => new Date(),
  ) {}

  start(input: NewRequest): Promise<{ requestId: string; turnId?: string; created: boolean }> {
    return startRequest(this.database, input);
  }

  startNextTurn(requestId: string): Promise<void> {
    return startNextTurn(this.database, requestId);
  }

  setProject(requestId: string, userId: string, project: ProjectRef): Promise<boolean> {
    return setProject(this.database, requestId, userId, project);
  }

  setReviewChoice(requestId: string, userId: string, choice: ReviewChoice): Promise<{ skipReview: boolean; bookmarked: boolean; situation?: Situation } | undefined> {
    return setReviewChoice(this.database, requestId, userId, choice);
  }

  retitle(requestId: string, from: string, to: string): Promise<boolean> {
    return retitle(this.database, requestId, from, to);
  }

  setClaudeSession(requestId: string, sessionId: string): Promise<void> {
    return setClaudeSession(this.database, requestId, sessionId);
  }

  find(id: string): Promise<RequestRecord | undefined> {
    return findRequest(this.database, id);
  }

  list(userId: string, limit: number): Promise<RequestRecord[]> {
    return listRequests(this.database, userId, limit);
  }

  sessionTurns(userId: string, sessionId: string, limit: number): Promise<RequestRecord[]> {
    return sessionTurnsOf(this.database, userId, sessionId, limit);
  }

  turns(requestId: string): Promise<RequestTurn[]> {
    return turnsOfRequest(this.database, requestId);
  }

  priorTurns(request: TurnRef & Pick<RequestRecord, "userId" | "kind">, limit: number): Promise<PriorTurn[]> {
    return priorTurnsOf(this.database, request, limit);
  }

  previousTurnAwaitsReply({ id, turnId }: TurnRef): Promise<boolean> {
    return previousTurnAwaitsReply(this.database, id, turnId);
  }

  steps(ref: TurnRef): Promise<StepRecord[]> {
    return readSteps(this.database, ref);
  }

  entities(ref: TurnRef): Promise<RequestEntityRecord[]> {
    return readEntities(this.database, ref);
  }

  markStarting(ref: TurnRef): Promise<void> {
    return markStarting(this.database, ref);
  }

  markRunning(ref: TurnRef): Promise<void> {
    return markRunning(this.database, ref);
  }

  setMayHaveActed(requestId: string, mayHaveActed: boolean): Promise<void> {
    return setMayHaveActed(this.database, requestId, mayHaveActed);
  }

  beginSteps(ref: TurnRef, steps: readonly NewStep[], dispatch?: DispatchRecord): Promise<void> {
    return beginSteps(this.database, ref, steps, dispatch);
  }

  async answer(ref: TurnRef, dispatch: DispatchRecord, message: string): Promise<void> {
    await inTransaction(this.database, undefined, async (tx) => {
      await beginSteps(this.database, ref, [], dispatch, tx);
      const outcome = { ...(ref.turnId ? { turnId: ref.turnId } : {}), message };
      await closeRequest(tx, ref.id, "completed", outcome, this.clock());
    });
  }

  handToHermes(ref: TurnRef, dispatch: DispatchRecord): Promise<void> {
    return handToHermes(this.database, ref, dispatch);
  }

  handToModel(ref: TurnRef, dispatch: DispatchRecord, model: ModelSelection): Promise<void> {
    return handToModel(this.database, ref, dispatch, model);
  }

  markStepRunning(stepId: string): Promise<void> {
    return markStepRunning(this.database, stepId);
  }

  recordThought(stepId: string, thought: StepThought): Promise<void> {
    return recordThought(this.database, stepId, thought);
  }

  recordStepEvent(stepId: string, event: StepEvent): Promise<void> {
    return recordStepEvent(this.database, stepId, event);
  }

  recordUsage(stepId: string, usage: TokenUsage): Promise<void> {
    return recordUsage(this.database, stepId, usage);
  }

  recordStepAnswer(stepId: string, text: string): Promise<void> {
    return recordStepAnswer(this.database, stepId, text);
  }

  recordStepSuccess(tx: unknown, input: {
    requestId: string;
    stepId: string;
    entities: readonly NewEntity[];
    timings: Record<string, number>;
  }): Promise<void> {
    return recordStepSuccess(this.database, tx, input);
  }

  recordStepEntities(tx: unknown, input: { requestId: string; stepId: string; entities: readonly NewEntity[] }): Promise<void> {
    return recordStepEntities(this.database, tx, input);
  }

  recordQueryResult(input: {
    requestId: string;
    stepId: string;
    result: RequestQueryResult;
    timings: Record<string, number>;
  }): Promise<void> {
    return recordQueryResult(this.database, input);
  }

  failStep(input: { requestId: string; stepId: string; errorCode: string; timings?: Record<string, number> }): Promise<void> {
    return failStep(this.database, input);
  }

  markFinalized(
    tx: unknown | undefined,
    entity: Pick<RequestEntityRecord, "kind" | "id" | "stepId">,
    links: readonly LinkRecord[],
  ): Promise<void> {
    return markFinalized(this.database, tx, entity, links);
  }

  async finish(requestId: string, status: "completed" | "failed" | "interrupted", outcome: RequestOutcome): Promise<void> {
    await inTransaction(this.database, undefined, (tx) => closeRequest(tx, requestId, status, outcome, this.clock()));
  }

  completeVoice(tx: unknown, input: { requestId: string; taskId: string }): Promise<void> {
    return completeVoice(this.database, tx, input);
  }

  cancel(requestId: string): Promise<string[]> {
    return cancelRequest(this.database, requestId);
  }
}
