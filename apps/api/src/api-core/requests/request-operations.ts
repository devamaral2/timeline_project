import type {
  ModelSelection, RequestDto, RequestTurnDto, StartModelRequestInput, StartEditRequestInput, StartHermesRequestInput,
  StartRequestInput, StartVoiceRequestInput,
} from "@repo/contracts";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/http-errors";
import type { FoodGenerationPayload } from "../../domain/ports";
import { isChatKind, isInProgressAgentStatus, isOpenAgentStatus, isScheduledTaskKind} from "../../domain/agent-status";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import { jobErrorCode, WorkerAttemptsExhaustedError, type JobFailureHandler, type JobsService } from "../../infrastructure/jobs/jobs.service";
import { FOOD_GENERATION_JOB } from "../../infrastructure/persistence/artifacts/repositories/food-generation";
import { assertConfigOwner } from "../agent/config/agent-config-access";
import type { GenerateFoodUseCase } from "../artifacts/generate-food.usecase";
import type { ModelTurnWorker } from "./model-turn-worker";
import type { HermesTurnWorker } from "./hermes-turn-worker";
import type { ChatTitlePayload, ChatTitleWorker } from "./chat-title-worker";
import { loadAgentDefinition, uiConfig } from "./request-config";
import type { RequestDispatcher } from "./request-dispatcher";
import type { RequestEditTargetWorker } from "./request-edit-target-worker";
import type { RequestEditWorker } from "./request-edit-worker";
import type { RequestEntityWorker } from "./request-entity-worker";
import { requestErrorCode } from "./request-errors";
import type { RequestFinalizer } from "./request-finalizer";
import type { RequestQueryWorker } from "./request-query-worker";
import type { StepPayload } from "./request-step-common";
import {
  ENTITY_AGENT, ENTITY_EDIT_AGENTS, isAgent, parseFallbackCommand, profileOf, REQUEST_JOBS, STEP_AGENTS, TARGET_EDIT_AGENTS,
} from "./request-steps";
import { askedAt, type RequestRecord, type RequestStore, type RequestTurn } from "./request-store";
import type { RequestTargetEditWorker } from "./request-target-edit-worker";
import { answeredBy, toRequestDto, type RequestProgress } from "./request-view";
import type { VoiceTaskWorker } from "./voice-task-worker";

export const DEFAULT_REQUEST_LIST_LIMIT = 20;
export const MAX_REQUEST_LIST_LIMIT = 50;

export interface RequestWorkers {
  dispatcher: RequestDispatcher;
  /** O agente unico de escrita do chat. */
  entity: RequestEntityWorker;
  /** A edicao de uma tarefa ou de um artefato de texto aberto na tela de detalhe. */
  edit: RequestEditWorker;
  query: RequestQueryWorker;
  finalizer: RequestFinalizer;
  editTarget: RequestEditTargetWorker;
  targetEdit: RequestTargetEditWorker;
  hermes: HermesTurnWorker;
  model: ModelTurnWorker;
  voice: VoiceTaskWorker;
  /** O titulo da conversa, depois do primeiro turno. */
  title: ChatTitleWorker;
  food: GenerateFoodUseCase;
  /**
   * Os agentes de perfil (pi, ADR 0038). O perfil `geral` serve o modo modelo em qualquer runtime; os demais so viram
   * destino com `AGENT_RUNTIME=pi`.
   */
  profile?: ProfileStepWorker;
  /**
   * `/hermes` vai ao perfil `geral` como passo, no lugar da rota do Hermes. Ligado so com `AGENT_RUNTIME=pi`: com o
   * `hermes` o worker de perfil existe (o modo modelo o usa), mas o Hermes segue como esta.
   */
  hermesViaGeneral?: boolean;
}

/** O passo de um agente de perfil: quem o executa e o executor, nao um `.md` de passo. */
export interface ProfileStepWorker {
  run(payload: StepPayload, signal?: AbortSignal): Promise<void>;
}

/** Registra os handlers da fila dos pedidos e expoe o que o transporte precisa: iniciar, acompanhar e cancelar. */
/**
 * A escolha que um pedido por passos guarda. O Claude Code da assinatura so conversa (ADR 0037): os passos rodam no
 * modelo do servidor, e o pedido nao guarda essa escolha. Sem ela, o despacho nao entrega um pedido de configuracao ao
 * Claude Code (`request.model ?? padrao`), o artefato sai assinado pelo modelo que escreveu e a resposta nao diz que foi
 * o Claude Code.
 */
function stepsModel(selection: ModelSelection | undefined): ModelSelection | undefined {
  return selection?.provider === "claude_code" ? undefined : selection;
}

export class RequestOperations {
  private started = false;

  constructor(
    private readonly jobs: Pick<JobsService, "register" | "cancelOfTasks" | "progressOfTask">,
    private readonly store: RequestStore,
    private readonly workers: RequestWorkers,
  ) {}

  /** Registra cada handler uma vez; o lifecycle do processo chama antes de o worker comecar a pegar jobs. */
  startHandlers(): void {
    if (this.started) return;
    const { workers } = this;
    // Um `.md` que falta ou quebrou derruba a subida, em vez de virar "erro interno" na primeira edicao.
    for (const agent of [...STEP_AGENTS, "failure-explainer", "chat-title", "schedule"]) loadAgentDefinition(agent);

    this.jobs.register(REQUEST_JOBS.dispatch, async (raw, context) => {
      await workers.dispatcher.run((raw as { requestId: string }).requestId, context.signal);
    }, { onFailure: this.failRequest(uiConfig.dispatchFailed) });
    this.jobs.register(REQUEST_JOBS.editTarget, async (raw) => {
      await workers.editTarget.run((raw as { requestId: string }).requestId);
    }, { onFailure: this.failRequest(uiConfig.dispatchFailed) });
    this.jobs.register(REQUEST_JOBS.step, async (raw, context) => {
      await this.runStep(raw as StepPayload, context.signal);
    }, { onFailure: this.failStep });
    this.jobs.register(REQUEST_JOBS.finalize, async (raw, context) => {
      await workers.finalizer.run(raw as StepPayload, context.signal);
    }, { onFailure: this.failRequest() });
    this.jobs.register(REQUEST_JOBS.hermes, async (raw, context) => {
      await workers.hermes.run((raw as { requestId: string }).requestId, {
        signal: context.signal, progress: (value) => context.progress(value),
      });
    }, { onFailure: this.failRequest() });
    this.jobs.register(REQUEST_JOBS.model, async (raw, context) => {
      await workers.model.run((raw as { requestId: string }).requestId, {
        signal: context.signal, progress: (value) => context.progress(value),
      });
    }, { onFailure: this.failRequest() });
    this.jobs.register(REQUEST_JOBS.voice, async (raw) => {
      await workers.voice.run((raw as { requestId: string }).requestId);
    }, { onFailure: this.failRequest() });
    this.jobs.register(REQUEST_JOBS.chatTitle, async (raw, context) => {
      await workers.title.run(raw as ChatTitlePayload, context.signal);
    }, {
      // O titulo e so um enfeite: sem ele a conversa segue com o provisorio, e nada nela fica aberto por causa do job.
      onFailure: async (raw, _context, error) => {
        console.warn(`[requests] titulo da conversa ${(raw as ChatTitlePayload).requestId} nao gerado`, jobErrorCode(error));
      },
    });
    this.jobs.register(FOOD_GENERATION_JOB, async (raw, context) => {
      if (context.taskId) {
        await this.store.markStarting({ id: context.taskId });
        await this.store.markRunning({ id: context.taskId });
      }
      await workers.food.execute(raw as FoodGenerationPayload);
    }, {
      onFailure: async (raw) => {
        await workers.food.fail(raw as FoodGenerationPayload);
      },
    });
    this.started = true;
  }

  /** O passo roda no worker do agente dele. */
  private async runStep(payload: StepPayload, signal: AbortSignal): Promise<void> {
    const step = (await this.store.steps({ id: payload.requestId })).find((candidate) => candidate.id === payload.stepId);
    if (!step) return;
    const { agent } = step;
    if (agent === ENTITY_AGENT) return this.workers.entity.run(payload, signal);
    if (isAgent(ENTITY_EDIT_AGENTS, agent)) return this.workers.edit.run(agent, payload, signal);
    if (isAgent(TARGET_EDIT_AGENTS, agent)) return this.workers.targetEdit.run(agent, payload, signal);
    if (agent === "query") return this.workers.query.run(payload, signal);
    if (profileOf(agent)) {
      if (!this.workers.profile) throw new Error(`Profile step without a worker: ${agent}`);
      return this.workers.profile.run(payload, signal);
    }
    throw new Error(`Step agent without a worker: ${agent}`);
  }

  /** O job do passo morreu (worker caiu, tentativas esgotadas): o passo fica vermelho e a finalizacao fecha o pedido. */
  private readonly failStep: JobFailureHandler = async (raw, _context, error) => {
    const { requestId, stepId } = raw as StepPayload;
    await this.store.failStep({ requestId, stepId, errorCode: jobErrorCode(error) });
  };

  /** O job que conduz o pedido morreu: o pedido nunca fica aberto sem ninguem trabalhando nele. */
  private failRequest(message?: string): JobFailureHandler {
    return async (raw, _context, error) => {
      const { requestId, turnId } = raw as { requestId: string; turnId?: string };
      const outcome = { ...(turnId ? { turnId } : {}), errorCode: requestErrorCode(jobErrorCode(error)), ...(message ? { message } : {}) };
      // O worker morreu com o job e as tentativas acabaram: o pedido foi interrompido. So quem estava `running` se
      // interrompe; um pedido que ainda nao tinha comecado cai no `failed`, para nunca ficar aberto sem ninguem.
      if (error instanceof WorkerAttemptsExhaustedError) await this.store.finish(requestId, "interrupted", outcome);
      await this.store.finish(requestId, "failed", outcome);
    };
  }

  /**
   * `POST /api/requests`: a mensagem do chat. Sem `sessionId` nasce a conversa (uma tarefa `chat`) e o primeiro turno;
   * com o id de uma conversa, acrescenta um turno a ela: a resposta e o id da conversa, o mesmo em toda mensagem, e o
   * turno e o `clientMessageId`. O JEV de entrada decide o destino do turno (consulta, escrita, modo modelo ou Hermes).
   * Quem confere se o provedor e o modelo escolhidos valem neste ambiente e a rota, antes daqui.
   */
  async start(input: StartRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    await this.assertSession(input.sessionId, actor);
    // `fallback: <pedido>`: o pedido guarda so o pedido e o despacho pula o JEV, direto ao Hermes.
    const forced = parseFallbackCommand(input.text);
    const model = stepsModel(input.model);
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: "steps", text: forced ?? input.text, context: input.context,
      sessionId: input.sessionId, clientMessageId: input.clientMessageId, job: REQUEST_JOBS.dispatch,
      ...(forced ? { forceFallback: true } : {}),
      // A escolha do usuario fica no pedido: os agentes dos passos rodam com ela.
      ...(model ? { model } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return requestId;
  }

  /**
   * `POST /api/requests/edit`, a edicao pela tela de detalhe (ADR 006): o pedido nasce ja com o alvo; o worker
   * escolhe o agente. Skills e agentes do Hermes mudam o comportamento de todos os pedidos, entao so o dono
   * (ADR 0004) edita.
   */
  async startEdit(input: StartEditRequestInput, actor: AuthenticatedUser): Promise<string> {
    this.assertSelf(input.userId, actor);
    if (input.entityType === "skill_artifact" || input.entityType === "agent_artifact") assertConfigOwner(actor);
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

  /**
   * `POST /api/requests/hermes`: a mensagem vai para o Hermes (ADR 004). O Hermes e do dono: so ele fala com o proprio.
   * A conversa com o Hermes e uma tarefa `chat` como a do assistente: o primeiro turno fixa a rota, os seguintes vao ao
   * Hermes na mesma sessao (o id da conversa), e a resposta e o id da conversa.
   */
  async startHermes(input: StartHermesRequestInput, actor: AuthenticatedUser): Promise<RequestDto> {
    if (input.userId !== actor.userId) throw new ForbiddenError();
    await this.assertSession(input.sessionId, actor);
    // Com os agentes de perfil (pi) o Hermes nao existe: o pedido e um `fallback:` e vai direto ao agente geral, como
    // passo, na mesma conversa dos outros agentes. Num pedido antigo continua a rota do Hermes.
    const toGeneral = this.workers.profile !== undefined && this.workers.hermesViaGeneral === true;
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: toGeneral ? "steps" : "hermes", text: input.text, sessionId: input.sessionId,
      clientMessageId: input.clientMessageId, job: toGeneral ? REQUEST_JOBS.dispatch : REQUEST_JOBS.hermes,
      ...(toGeneral ? { forceFallback: true } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return this.view(requestId, actor);
  }

  /**
   * `POST /api/requests/model`: a mensagem vai para o modelo escolhido (ADR 0019); a conversa e uma tarefa `chat` e o
   * provedor, o modelo e o esforco do primeiro turno valem para todos. Com as ferramentas da agenda
   * ligadas, o modelo age como o dono do MCP, entao so esse dono (`owner`) fala com ele; sem elas, cada um fala com o
   * proprio. Quem confere se o provedor e o modelo valem neste ambiente e a rota, antes daqui.
   */
  async startModel(input: StartModelRequestInput, actor: AuthenticatedUser, owner?: string): Promise<RequestDto> {
    if (input.userId !== actor.userId || (owner !== undefined && actor.userId !== owner)) throw new ForbiddenError();
    await this.assertSession(input.sessionId, actor);
    const { requestId } = await this.store.start({
      kind: "chat", userId: input.userId, route: "model", text: input.text, sessionId: input.sessionId,
      clientMessageId: input.clientMessageId, model: input.model, job: REQUEST_JOBS.model,
      ...(input.projectId ? { projectId: input.projectId } : {}),
    });
    return this.view(requestId, actor);
  }

  /** `POST /api/requests/voice`: a fala vira um pedido, e o pedido gera a tarefa. */
  async startVoice(input: StartVoiceRequestInput, actor: AuthenticatedUser): Promise<string> {
    const { requestId } = await this.store.start({
      userId: actor.userId, route: "voice", text: input.transcript,
      clientMessageId: input.clientMessageId, job: REQUEST_JOBS.voice,
    });
    return requestId;
  }

  async view(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    return this.toDto(await this.owned(id, actor), true);
  }

  /** Os pedidos do usuario, do mais novo para o mais antigo, sem o rastro de cada um. */
  async list(actor: AuthenticatedUser, limit = DEFAULT_REQUEST_LIST_LIMIT): Promise<RequestDto[]> {
    const requests = await this.store.list(actor.userId, Math.min(Math.max(1, limit), MAX_REQUEST_LIST_LIMIT));
    return Promise.all(requests.map((request) => this.toDto(request, false)));
  }

  /**
   * `POST /api/requests/:id/cancel`: cancela os jobs vivos do pedido e dos passos e marca como cancelado o que nao
   * terminou. O pedido que calcula um alimento nao se cancela por aqui: apagar o alimento e o caminho. O turno da conversa
   * local tambem nao (409): so o desktop o cancela. Nem a tarefa agendada (409): cancela-se a execucao dela.
   */
  async cancel(id: string, actor: AuthenticatedUser): Promise<RequestDto> {
    const request = await this.owned(id, actor);
    // Cancelar a agendada a deixaria num status final, e ela nao rodaria mais (ADR 0036).
    if (isScheduledTaskKind(request.kind)) throw new ConflictError("A tarefa agendada não se cancela: cancele a execução em andamento.");
    if (request.route === "food") throw new ConflictError("Delete the food artifact to stop its generation");
    // A conversa local roda no computador da pessoa (ADR 0032): a API nao a executa, entao so o desktop cancela.
    if (request.route === "local") throw new ConflictError("A local chat turn is cancelled on the desktop only; the API does not run it");
    const taskIds = await this.store.cancel(request.id);
    await this.jobs.cancelOfTasks(taskIds, request.userId);
    // Numa conversa, o turno que esperava atras do cancelado comeca so agora: o job dele nao e cancelado junto.
    await this.store.startNextTurn(request.id);
    return this.view(id, actor);
  }

  private async toDto(request: RequestRecord, detailed: boolean): Promise<RequestDto> {
    if (isChatKind(request.kind) && detailed) {
      const turns = await this.store.turns(request.id);
      if (turns.length > 0) return this.chatDto(turns);
    }
    const live = detailed && (request.route === "hermes" || request.route === "model")
      && isInProgressAgentStatus(request.status);
    const [steps, entities, progress] = await Promise.all([
      this.store.steps(request),
      this.store.entities(request),
      live ? this.jobs.progressOfTask(request.id) : undefined,
    ]);
    return toRequestDto(request, steps, entities, {
      progress: (progress ?? undefined) as RequestProgress | undefined, withTrace: detailed,
    });
  }

  /**
   * A conversa: cada turno e um `RequestDto` do turno (o registro, os passos e o que eles tocaram) e a conversa espelha o
   * ultimo. O progresso do job vivo e do turno em andamento, o mais antigo aberto.
   */
  private async chatDto(turns: readonly RequestTurn[]): Promise<RequestDto> {
    const active = turns.find((turn) => isOpenAgentStatus(turn.record.status));
    const progress = active && ["hermes", "model"].includes(active.record.route)
      ? await this.jobs.progressOfTask(active.record.id)
      : undefined;
    const dtos = turns.map((turn) => toRequestDto(turn.record, turn.steps, turn.entities, {
      ...(turn === active && progress ? { progress: progress as RequestProgress } : {}), withTrace: true,
    }));
    const last = dtos.at(-1) as RequestDto;
    return { ...last, turns: dtos.map((dto, index) => turnOf(dto, turns[index] as RequestTurn)) };
  }

  /** Pedido de outro usuario recebe o mesmo 404 de um id que nao existe. */
  private async owned(id: string, actor: AuthenticatedUser): Promise<RequestRecord> {
    const request = await this.store.find(id);
    if (!request || request.userId !== actor.userId) throw new NotFoundError("Request not found");
    return request;
  }

  private assertSelf(userId: string, actor: AuthenticatedUser): void {
    if (userId !== actor.userId) throw new ForbiddenError("Sem permissão para acessar os dados deste usuário");
  }

  /** A sessao e o primeiro pedido dela: precisa ser do usuario e nao ser, ela mesma, uma continuacao. */
  private async assertSession(sessionId: string | undefined, actor: AuthenticatedUser): Promise<void> {
    if (!sessionId) return;
    const first = await this.store.find(sessionId);
    if (!first || first.userId !== actor.userId) throw new NotFoundError("Session not found");
    if (first.sessionId) throw new BadRequestError("sessionId must be the first request of the session");
  }
}

/** O que a conversa mostra de um turno: o `RequestDto` dele sem a identidade da tarefa, que e a da conversa. */
function turnOf(dto: RequestDto, turn: RequestTurn): RequestTurnDto {
  const { record } = turn;
  const responder = answeredBy(record, turn.steps);
  return {
    id: record.turnId ?? record.id,
    route: dto.route,
    status: dto.status,
    text: record.prompt,
    createdAt: askedAt(record).toISOString(),
    ...(record.finishedAt ? { finishedAt: record.finishedAt.toISOString() } : {}),
    steps: dto.steps,
    entities: dto.entities,
    ...(dto.agent ? { agent: dto.agent } : {}),
    ...(dto.message ? { message: dto.message } : {}),
    ...(dto.errorCode ? { errorCode: dto.errorCode } : {}),
    ...(dto.progress ? { progress: dto.progress } : {}),
    ...(dto.trace ? { trace: dto.trace } : {}),
    ...(responder ? { answeredBy: responder } : {}),
  };
}
