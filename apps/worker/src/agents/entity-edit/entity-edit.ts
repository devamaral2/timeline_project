import { sanitizeEntries } from "@repo/sanitizer";
import { randomUUID } from "node:crypto";
import {
  completeStructured,
  type JobContext,
  type JobHandler,
  LeaseLostError,
  type ModelSelection,
  type ResolvedModel,
  RunCancelledError,
  RunFailedError,
  StructuredCompletionError,
  WorkerShutdownError,
} from "@repo/agents";
import { runOriginPort } from "@repo/agents/store";
import type { DataOrigin } from "@repo/contracts/data-origin";
import type { ModelEffort } from "@repo/contracts";
import { type AgentRunUpdateData, agentRunUpdateDataSchemas, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import {
  AgentWorkspace,
  ArtifactNotFoundError,
  ArtifactValidationError,
  artifactModelOf,
  calculateFoodTotals,
  EntityBatchConflictError,
  type FoodData,
  type FoodItem,
  type PlaceResolver,
  ProjectNotFoundError,
  parseFoodData,
  TaskNotFoundError,
  TaskValidationError,
} from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { parseFoodDescription, type StructuredCompletion } from "@repo/voice";
import type { z } from "zod";
import { agentWriteKey } from "../domain-capability/domain-capability";
import type { TouchedEntity } from "../domain-capability/run-updates-port";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import type { InjectionTripwire } from "../injection-guard/guard";
import { createJobTripwire } from "../injection-guard/job-guard";
import { checkerModel } from "../model-choice/checker";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { toRunFailure } from "../structured-completion/structured-completion";
import { artifactPlan, type EditPlan, foodPlan, hasChanges, sleepPlan, taskPlan, trainingPlan } from "./plan";
import { describeTargetedEdit, type EditAgent, STEP_LABEL, systemPromptFor, TOOL_NAME } from "./prompts";
import { artifactEditOutput, foodEditOutput, sleepEditOutput, taskEditOutput, trainingEditOutput } from "./schemas";
import {
  type EditEntityType,
  type LoadedTarget,
  loadTarget,
  TARGET_FAILURE_CODE,
  TARGET_FAILURE_TEXT,
  type TargetFailure,
} from "./target";

/** O tipo de execucao e de job da edicao por IA da entidade aberta na tela: e por ele que o worker acha este handler. */
export const ENTITY_EDIT_KIND = "entity-edit";

/** O orcamento da chamada ao modelo (com as repeticoes do runtime): o modelo escolhido pelo usuario pode ser lento. */
const EDIT_TIMEOUT_MS = 90_000;
/** A estimativa de nutrientes de um alimento (itens e receita) e mais longa que a edicao. */
const ESTIMATE_TIMEOUT_MS = 120_000;
/** O passo da caixa do pedido: um so, o do agente de edicao do alvo. */
const STEP_ID = "edit";
const PAGE = 500;
/** A chave de idempotencia de cada coisa criada pela edicao e derivada da execucao e desta chamada, nunca sorteada. */
const TOOL_CALL = "entity-edit";

export interface EntityEditHandlerOptions extends PersonRunOptions {
  /** O `app.db`: a entidade editada mora nele. */
  appDatabase: SqliteDatabase;
  /** Troca o lugar dito pelo endereco de um lugar que existe. Sem ele, o local fica como foi dito. */
  places?: PlaceResolver;
  timeoutMs?: number;
}

interface EditPayload {
  text: string;
  entityType: EditEntityType;
  entityId: string;
  model?: { provider: ModelSelection["provider"]; model: string; effort: ModelEffort };
}

/**
 * Uma falha que o pedido mostra: o `code` e o do passo (`rejected`, `nothing_to_change`, `target_unknown`, `agent_invalid`) ou
 * o do contrato de pedidos (`invalid_input`, `conflict`). Vira `"<code>: <detalhe>"` no erro da execucao.
 */
class EditFailure extends Error {
  constructor(
    readonly code: string,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = "EditFailure";
  }
}

/** Erro de regra do dominio vira falha `rejected`: repetir nao muda nada. */
function domainFailure(error: unknown): unknown {
  if (error instanceof ArtifactValidationError || error instanceof TaskValidationError || error instanceof ProjectNotFoundError) {
    return new EditFailure("rejected", error.message);
  }
  if (error instanceof ArtifactNotFoundError || error instanceof TaskNotFoundError) {
    return new EditFailure("invalid_input", TARGET_FAILURE_TEXT.not_found);
  }
  if (error instanceof EntityBatchConflictError) return new EditFailure("conflict", error.message);
  return error;
}

/** Quem pediu para parar (cancelamento, lease perdido, desligamento) interrompe antes de gravar: o motivo e o do `signal`. */
function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new RunCancelledError();
}

/** Um worker que perdeu o lease ou esta desligando nao decide nada: outro worker retoma a execucao do ponto em que ela esta. */
function lostTheRun(error: unknown, signal: AbortSignal): boolean {
  return (
    error instanceof LeaseLostError ||
    error instanceof WorkerShutdownError ||
    signal.reason instanceof LeaseLostError ||
    signal.reason instanceof WorkerShutdownError
  );
}

/** A falha ja e definitiva? A que repetir nao resolve e a da ultima tentativa fecham o passo; o lease perdido e o desligamento, nao. */
function isFinal(error: unknown, context: JobContext): boolean {
  if (lostTheRun(error, context.signal)) return false;
  if (error instanceof RunFailedError && !error.retryable) return true;
  return context.job.attempts >= context.job.maxAttempts;
}

/** O `code` do erro do modelo da pessoa (`model_key_missing`...) ou da conferencia de conteudo, que o passo mostra. */
const modelErrorCode = (error: unknown): string | undefined =>
  error instanceof Error ? /^(model_[a-z_]+|prompt_injection|content_unverified):/.exec(error.message)?.[1] : undefined;

const isCancelled = (error: unknown, signal: AbortSignal) =>
  error instanceof RunCancelledError || (signal.aborted && signal.reason instanceof RunCancelledError);

/** Onde a decisao do modelo fica guardada nos metadados da execucao. */
const SAVED_EDIT_KEY = "entityEdit";

/** A decisao do modelo (`meta.entityEdit`): o que ele devolveu para o alvo e o que a estimativa calculou para o alimento. */
interface SavedEdit {
  edit: unknown;
  generatedFood?: FoodData;
}

/** O modelo resolvido desta edicao, com o esforco e o sinal da chave dele. */
interface EditModel {
  model: ResolvedModel;
  effort: ModelEffort;
  signal: AbortSignal;
}

/** A edicao na forma das ferramentas de dominio, a partir da decisao (a mesma de quando o modelo respondeu ou a guardada). */
function planOf(agent: EditAgent, saved: SavedEdit): EditPlan {
  switch (agent) {
    case "task-edit":
      return taskPlan(taskEditOutput.shape.edits.element.parse(saved.edit));
    case "artifact-edit":
      return artifactPlan(artifactEditOutput.shape.edits.element.parse(saved.edit));
    case "sleep-edit":
      return sleepPlan(sleepEditOutput.shape.edits.element.parse(saved.edit));
    case "training-edit":
      return trainingPlan(trainingEditOutput.shape.edits.element.parse(saved.edit));
    case "food-edit":
      return foodPlan(foodEditOutput.shape.edits.element.parse(saved.edit), saved.generatedFood);
  }
}

/** A decisao que uma tentativa anterior guardou para este alvo, se ha e ainda vale. */
function savedEditOf(run: { meta: Record<string, unknown> } | undefined, target: LoadedTarget): SavedEdit | undefined {
  const saved = run?.meta[SAVED_EDIT_KEY] as SavedEdit | undefined;
  if (!saved || typeof saved !== "object") return undefined;
  const edit = saved.edit as { id?: unknown } | null;
  return edit?.id === target.id ? saved : undefined;
}

/**
 * O handler da edicao por IA da entidade aberta na tela de detalhe (`entity-edit`, ADR 006): carrega o alvo (tarefa, artefato de
 * texto, alimento, sono ou treino) e confere dono e tipo, pergunta ao modelo o que muda nele (`completeStructured`, uma chamada,
 * sem consulta nem pergunta de volta), e grava pelas ferramentas de dominio (`applyChanges`) com uma chave de idempotencia por
 * coisa criada (`agentWriteKey`). Quando a descricao do alimento muda, itens, totais e receita sao estimados de novo (o modelo
 * nunca escreve numeros). O que tocou fica no log como `entity.touched`, o ponto de retomada: repetida, a execucao nao chama o
 * modelo nem grava outra vez.
 */
export function createEntityEditHandler(options: EntityEditHandlerOptions): JobHandler {
  const { appDatabase } = options;
  const tasks = new SqliteTaskRepository(appDatabase);
  const artifacts = new SqliteArtifactRepository(appDatabase);
  const projects = new SqliteProjectQuery(appDatabase);
  const workspace = new AgentWorkspace({
    tasks,
    artifacts,
    taskCards: new SqliteTaskCardQuery(appDatabase),
    projects,
    workouts: new SqliteWorkoutCatalog(appDatabase),
    batchWriter: new SqliteEntityBatchWriter(appDatabase),
    places: options.places,
  });

  return async (context) => {
    const { store, run, fence, signal } = context;
    const payload = parseAgentRunPayload(ENTITY_EDIT_KIND, run.payload);
    if (!payload?.success) {
      throw new RunFailedError(`invalid_input: The entity-edit payload is invalid: ${payload ? payload.error.message : "unknown kind"}`, false);
    }
    const request = payload.data as EditPayload;
    refuseSensitiveData(request.text);

    async function write<T extends keyof typeof agentRunUpdateDataSchemas>(type: T, data: AgentRunUpdateData<T>): Promise<void> {
      const parsed = agentRunUpdateDataSchemas[type].safeParse(data);
      if (!parsed.success) throw new Error(`Invalid "${type}" update: ${parsed.error.message}`);
      await store.log.append(run.id, sanitizeEntries([{ type, payload: parsed.data }]), fence);
    }

    /** O que o log da execucao ja tem: o alvo tocado (a edicao foi gravada) e o estado do passo. */
    async function recorded(): Promise<{ touched: boolean; stepStarted: boolean; stepFinished: boolean }> {
      const seen = { touched: false, stepStarted: false, stepFinished: false };
      for (let afterSeq = 0; ; ) {
        const page = await store.log.read(run.id, { afterSeq, limit: PAGE });
        for (const entry of page) {
          const data = entry.payload as { kind?: string; id?: string } | null;
          if (entry.type === "entity.touched" && data?.id === request.entityId) seen.touched = true;
          if (entry.type === "step.started" && data?.id === STEP_ID) seen.stepStarted = true;
          if (entry.type === "step.finished" && data?.id === STEP_ID) seen.stepFinished = true;
        }
        if (page.length < PAGE) return seen;
        afterSeq = page[page.length - 1]?.seq ?? afterSeq;
      }
    }

    async function failTarget(failure: TargetFailure): Promise<never> {
      // O texto predefinido vai como a resposta do pedido: a leitura de compatibilidade o mostra no lugar da frase generica.
      // A linha `message` do log guarda a mensagem inteira do pi (a API a reduz a papel e texto na leitura).
      await store.log.append(
        run.id,
        sanitizeEntries([{ type: "message", payload: { message: { role: "assistant", content: [{ type: "text", text: TARGET_FAILURE_TEXT[failure] }] } } }]),
        fence,
      );
      throw new RunFailedError(`${TARGET_FAILURE_CODE[failure]}: ${TARGET_FAILURE_TEXT[failure]}`, false);
    }

    /** Resposta que o modelo nao acertou nem depois da correcao: falha do pedido (`invalidCode`), sem nova tentativa. */
    function completionFor(
      { model, effort, signal: modelSignal }: EditModel,
      timeoutMs: number,
      invalidCode: "agent_invalid" | "rejected",
    ): StructuredCompletion {
      return async (input) => {
        try {
          const result = await completeStructured({
            model,
            system: input.system,
            messages: [{ role: "user", content: input.prompt }],
            schema: input.schema,
            toolName: input.toolName,
            effort,
            signal: modelSignal,
            timeoutMs,
            run: { store, runId: run.id, fence },
          });
          return { value: result.value, model: result.model, provider: result.provider };
        } catch (error) {
          if (error instanceof StructuredCompletionError && error.code === "invalid") throw new EditFailure(invalidCode, error.message);
          throw toRunFailure(error);
        }
      };
    }

    /** O pedido ao agente do alvo: uma chamada, e o `id` que ele devolve tem de ser o do alvo. */
    async function ask<E extends { id: string }>(
      agent: EditAgent,
      schema: z.ZodType<{ edits: E[] }>,
      target: LoadedTarget,
      complete: StructuredCompletion,
    ): Promise<E> {
      const { value } = await complete({
        system: systemPromptFor(agent, run.createdAt),
        prompt: describeTargetedEdit(request.text, target),
        schema,
        toolName: TOOL_NAME[agent],
      });
      if (value.edits.some((edit) => edit.id !== target.id)) throw new EditFailure("target_unknown", "The model answered for another entity");
      const [edit] = value.edits;
      if (!edit) throw new EditFailure("nothing_to_change", "The model changed nothing");
      return edit;
    }

    /** O texto do alimento mudou: itens, totais e receita sao estimados de novo, como na criacao. */
    async function estimateFood(description: string, target: LoadedTarget, complete: StructuredCompletion): Promise<FoodData> {
      const estimate = await parseFoodDescription(description, { complete }).catch((error: unknown) => {
        if (error instanceof Error && error.message === "Food generation requires a valid recipe") {
          throw new EditFailure("rejected", error.message);
        }
        throw error;
      });
      const items: FoodItem[] = estimate.items.map((item) => ({
        id: randomUUID(),
        name: item.food,
        portion: item.portion,
        approximateWeightGrams: item.approximateWeightGrams,
        caloriesKcal: item.caloriesKcal,
        macronutrients: { ...item.macronutrients },
      }));
      return parseFoodData(
        {
          description,
          ...(target.food?.quantity ? { quantity: target.food.quantity } : {}),
          items,
          totals: calculateFoodTotals(items),
          recipe: estimate.recipe,
          nutritionSource: "model-estimate",
          generation: { status: "completed" },
        },
        1,
      );
    }

    /**
     * O que o modelo decidiu, como fica guardado na execucao (`meta.entityEdit`): a edicao que ele devolveu e, no alimento de
     * descricao nova, o conteudo que a estimativa calculou. E o ponto de retomada de antes da gravacao: uma nova tentativa
     * grava ESTA decisao, em vez de perguntar de novo ao modelo (que poderia dizer outra coisa).
     */
    async function decide(target: LoadedTarget, picked: EditModel, tripwire: InjectionTripwire): Promise<SavedEdit> {
      const resolved: EditModel = { ...picked, signal: AbortSignal.any([picked.signal, tripwire.signal]) };
      // O que a entidade guarda (o texto de uma pagina salva, uma transcricao, as notas) pode ter vindo de terceiros: passa pela
      // conferencia antes do modelo. O pedido (`request.text`) e da pessoa e fica de fora.
      await tripwire.require(
        JSON.stringify({ id: target.id, ...target.snapshot }),
        { source: "app", tool: "entity-edit", address: `${request.entityType}/${request.entityId}` },
        resolved.signal,
      );
      const complete = completionFor(resolved, options.timeoutMs ?? EDIT_TIMEOUT_MS, "agent_invalid");
      switch (target.agent) {
        case "task-edit":
          return { edit: await ask(target.agent, taskEditOutput, target, complete) };
        case "artifact-edit":
          return { edit: await ask(target.agent, artifactEditOutput, target, complete) };
        case "sleep-edit":
          return { edit: await ask(target.agent, sleepEditOutput, target, complete) };
        case "training-edit":
          return { edit: await ask(target.agent, trainingEditOutput, target, complete) };
        case "food-edit": {
          const edit = await ask(target.agent, foodEditOutput, target, complete);
          const description = edit.description?.trim();
          if (!description || description === target.food?.description) return { edit };
          // O modelo nunca escreve numeros: a estimativa e outra chamada, com o texto novo como dado.
          const estimator = completionFor(resolved, ESTIMATE_TIMEOUT_MS, "rejected");
          return { edit, generatedFood: await estimateFood(description, target, estimator) };
        }
      }
    }

    /** O que a edicao tocou, na ordem do pipeline antigo: o que foi alterado primeiro, depois o que nasceu (as subtarefas). */
    function touchedOf(result: Awaited<ReturnType<AgentWorkspace["applyChanges"]>>): TouchedEntity[] {
      const entities = result.touched.map((item): TouchedEntity => ({
        kind: item.kind,
        id: item.id,
        ...(item.kind === "artifact" && item.artifactType ? { artifactType: item.artifactType } : {}),
        operation: item.operation,
        linkedTo: item.linkedTo,
      }));
      return [...entities.filter((item) => item.operation === "update"), ...entities.filter((item) => item.operation === "create")];
    }

    async function revisionOf(target: LoadedTarget): Promise<number | undefined> {
      return target.kind === "task" ? (await tasks.findById(target.id))?.revision : (await artifacts.findById(target.id))?.revision;
    }

    async function apply(target: LoadedTarget, edit: EditPlan, resumed: boolean, origin: DataOrigin): Promise<TouchedEntity[]> {
      throwIfAborted(signal);
      try {
        const result = await workspace.applyChanges({
          userId: run.userId,
          runId: run.id,
          origin,
          writeKey: (slot) => agentWriteKey(run.id, TOOL_CALL, slot),
          ...(edit.taskEdit ? { taskEdits: [edit.taskEdit] } : {}),
          ...(edit.artifactEdit ? { artifactEdits: [edit.artifactEdit] } : {}),
          ...(request.model ? { model: artifactModelOf(request.model.provider, request.model.model) } : {}),
        });
        // Os valores sao absolutos: pedir o que a entidade ja tem nao muda nada (nem revisao), e isso e nao ter o que mudar.
        const created = result.touched.some((item) => item.operation === "create");
        // Na retomada a gravacao pode ja ter acontecido na tentativa que caiu: o que falta e so registrar o que foi tocado.
        if (!resumed && !created && (await revisionOf(target)) === target.revision) {
          throw new EditFailure("nothing_to_change", "The entity already has what was asked");
        }
        return touchedOf(result);
      } catch (error) {
        throw domainFailure(error);
      }
    }

    const done = { entityType: request.entityType, entityId: request.entityId };

    // O fim ja foi gravado (o retry, o worker que retoma): a execucao nao chama o modelo nem grava outra vez.
    const before = await recorded();
    const target = await loadTarget({ tasks, artifacts }, run.userId, request.entityType, request.entityId);
    if (before.touched) {
      if (before.stepStarted && !before.stepFinished && "agent" in target) {
        await write("step.finished", { id: STEP_ID, agent: target.agent, label: STEP_LABEL[target.agent], status: "completed" });
      }
      return done;
    }
    if (request.entityType === "skill_artifact" || request.entityType === "agent_artifact") {
      throw new RunFailedError(
        `invalid_input: The entity-edit run does not edit skill or agent files (${request.entityType}): they are edited by agent-file-edit`,
        false,
      );
    }
    if ("failure" in target) return failTarget(target.failure);
    const origins = runOriginPort(store.runs, run.id, run.userId);
    // O registro vai ao modelo: o `tool` marca a execucao antes, e o que ela gravar herda a classe (ADR 0082).
    if (target.origin === "tool") await origins.markOutsideRead();

    const init = { id: STEP_ID, agent: target.agent, label: STEP_LABEL[target.agent] };
    const finishStep = (status: "completed" | "failed" | "cancelled", errorCode?: string) =>
      write("step.finished", { ...init, status, ...(errorCode ? { errorCode } : {}) });

    if (!before.stepStarted) {
      await write("step.started", { ...init, status: "running" });
      await write("progress", { text: STEP_LABEL[target.agent] });
    }
    try {
      const earlier = savedEditOf(await store.runs.get(run.id), target);
      // A escolha que o pedido traz vale sobre o padrao da pessoa; a chave e sempre a dela.
      const saved =
        earlier ??
        (await withPersonModel(
          options,
          context,
          ({ model, choice, keys, signal: modelSignal }) =>
            decide(target, { model, effort: choice.effort, signal: modelSignal }, createJobTripwire(context, { model: checkerModel(options, context.run.userId, keys), mask: keys.mask })),
          request.model,
        ));
      const edit = planOf(target.agent, saved);
      if (!hasChanges(edit)) throw new EditFailure("nothing_to_change", "The model changed nothing");
      // Os metadados nao tem a posse do job: quem ja foi avisado de que a perdeu nao sobrescreve a decisao de outro worker.
      throwIfAborted(signal);
      if (!earlier) await store.runs.setMeta(run.id, { [SAVED_EDIT_KEY]: saved });
      const entities = await apply(target, edit, earlier !== undefined, await origins.current());
      await storeRunUpdates({ store, runId: run.id, fence }).recordTouched({ runId: run.id, toolCallId: TOOL_CALL, entities });
      await finishStep("completed");
      return done;
    } catch (error) {
      if (lostTheRun(error, signal)) throw error;
      if (isCancelled(error, signal)) {
        await finishStep("cancelled").catch(() => undefined);
        throw error;
      }
      if (error instanceof EditFailure) {
        await finishStep("failed", error.code).catch(() => undefined);
        throw new RunFailedError(error.message, false);
      }
      // A falha definitiva (a que repetir nao resolve, ou a da ultima tentativa) fecha o passo; a outra sobe para o worker tentar de novo.
      if (isFinal(error, context)) await finishStep("failed", modelErrorCode(error) ?? "internal").catch(() => undefined);
      throw error;
    }
  };
}
