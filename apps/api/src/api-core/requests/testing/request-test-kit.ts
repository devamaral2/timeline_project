import { InMemoryProjectQuery } from "../../projects/testing/in-memory-project.query";
import { vi } from "vitest";
import type { ScopedSqlOutcome } from "../../../domain/ports";
import { AgentFileNotFoundError } from "../../agent/config/agent-files.service";
import type {
  StructuredCompletionGateway, StructuredCompletionInput, StructuredCompletionResult,
} from "../../agent/gateways/structured-completion.gateway";
import { PiStructuredCompletionGateway } from "../../../infrastructure/pi/pi-structured-completion.gateway";
import { fail, SCRIPTED_MODEL, SCRIPTED_PROVIDER, say, ScriptedPiProvider } from "../../../infrastructure/pi/testing/scripted-pi-provider";
import { StubScopedSqlQuery } from "../../agent/testing/stub-scoped-sql-query";
import type { FoodParsingGateway } from "../../tasks/gateways/food-parsing.gateway";
import { InMemoryTaskDatabase } from "../../tasks/testing/in-memory-task-database";
import { InMemoryEntityBatchWriter } from "../../tasks/testing/in-memory-entity-batch-writer";
import { InMemoryTaskRepository } from "../../tasks/testing/in-memory-task.repository";
import { InMemoryWorkoutCatalog } from "../../tasks/testing/in-memory-workout.catalog";
import { InMemoryArtifactRepository } from "../../artifacts/testing/in-memory-artifact.repository";
import { ArtifactBuilder } from "../../artifacts/services/artifact-builder.service";
import { CreateTaskUseCase } from "../../tasks/create-task.usecase";
import { InMemoryRecurrenceRepository } from "../../recurrences/testing/in-memory-recurrence.repository";
import type { JevClient, JevResult } from "../jev.client";
import { RequestAgentRunner } from "../request-agent-runner";
import { uiConfig } from "../request-config";
import { RequestEditTargetWorker } from "../request-edit-target-worker";
import { RequestEditWorker } from "../request-edit-worker";
import { RequestEntityWorker } from "../request-entity-worker";
import { RequestFinalizer } from "../request-finalizer";
import { RequestQueryWorker } from "../request-query-worker";
import { DISPATCH_ROUTES, type DispatchRoute, type StepAgent } from "../request-steps";
import type { NewStep } from "../request-store";
import { RequestTargetEditWorker } from "../request-target-edit-worker";
import { InMemoryRequestStore } from "./in-memory-request-store";

export const NOW = new Date("2026-10-25T15:00:00Z");

/** Um modelo falso: devolve, por agente, a saida combinada (ou lanca o erro combinado). */
export class ScriptedStructuredGateway implements StructuredCompletionGateway {
  readonly calls: StructuredCompletionInput[] = [];
  readonly outputs = new Map<string, unknown>();
  /** O raciocinio que o modelo devolve junto da saida, por agente. */
  readonly reasonings = new Map<string, string>();
  failure?: Error;

  async complete(input: StructuredCompletionInput): Promise<StructuredCompletionResult> {
    this.calls.push(input);
    if (this.failure) throw this.failure;
    const output = this.outputs.get(input.schemaName);
    if (output === undefined) throw new Error(`sem saida combinada para ${input.schemaName}`);
    const reasoning = this.reasonings.get(input.schemaName);
    return { value: output, modelName: "stub", ...(reasoning ? { reasoning } : {}) };
  }
}

/**
 * O mesmo modelo falso, mas a chamada passa pelo gateway de verdade (`PiStructuredCompletionGateway`, spec #321 #327) e
 * por um provedor roteirizado dentro do pi: o que o teste combina em `outputs` e o que o pi manda ao "modelo" e le de
 * volta, em JSON, como em producao. `failure` segue lancado na porta, porque so a porta carrega o erro tipado que o
 * passo traduz em codigo (`FastStageError("timeout")`).
 */
export class PiScriptedStructuredGateway extends ScriptedStructuredGateway {
  private readonly provider = new ScriptedPiProvider();
  private readonly pi = new PiStructuredCompletionGateway({
    keys: { [SCRIPTED_PROVIDER]: "test-key" }, fixed: { provider: SCRIPTED_PROVIDER, model: SCRIPTED_MODEL },
    configureRuntime: this.provider.configureRuntime,
  });

  constructor() {
    super();
    this.provider.respond((request) => {
      const output = request.schemaName === undefined ? undefined : this.outputs.get(request.schemaName);
      return output === undefined ? fail(`sem saida combinada para ${request.schemaName}`) : say(JSON.stringify(output));
    });
  }

  override async complete(input: StructuredCompletionInput): Promise<StructuredCompletionResult> {
    this.calls.push(input);
    if (this.failure) throw this.failure;
    return this.pi.complete(input);
  }
}

/** Um JEV falso: responde com as escolhas combinadas e guarda o que recebeu. */
export function scriptedJev(answer: (questions: Record<string, unknown>, state: Record<string, unknown>) => JevResult | Error) {
  const ask = vi.fn(async (_call: unknown, state: Record<string, unknown>, questions: Record<string, unknown>) => {
    const result = answer(questions, state);
    if (result instanceof Error) throw result;
    return result;
  });
  return { client: { ask } as unknown as JevClient, ask };
}

export function confident(choice: string, confidence = 0.99): { choice: string; confidence: number; probability: number } {
  return { choice, confidence, probability: confidence };
}

/**
 * O que o JEV de entrada responde: `yes` na pergunta do destino dado e `no` nas outras; sem destino, `no` nas tres
 * (uma tarefa de agente). `overrides` troca respostas pelo nome da pergunta.
 */
export function dispatchAnswers(route?: DispatchRoute, overrides: Record<string, ReturnType<typeof confident>> = {}): JevResult {
  const answers: Record<string, ReturnType<typeof confident>> = {};
  for (const name of DISPATCH_ROUTES) answers[name] = confident(name === route ? "yes" : "no");
  return result({ ...answers, ...overrides });
}

export function result(answers: JevResult["answers"]): JevResult {
  return { model: "jev-test", latencyMs: 5, answers };
}

/** O que o agente de escrita devolve quando nada foi combinado: todas as listas vazias, com o combinado por cima. */
export function entityAnswer(over: Partial<Record<"tasks" | "artifacts" | "series" | "taskEdits" | "artifactEdits" | "seriesEdits", unknown[]>> & { query?: { sql: string } | null } = {}) {
  return { tasks: [], artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [], query: null, ...over };
}

/** A estimativa do alimento que o teste combina; a padrao e um alimento sem itens. */
export class ScriptedFoodParsing implements FoodParsingGateway {
  readonly texts: string[] = [];
  response: Awaited<ReturnType<FoodParsingGateway["parseFood"]>> = { items: [], modelProvider: "stub", modelName: "stub" };

  async parseFood(input: { text: string }) {
    this.texts.push(input.text);
    return this.response;
  }
}

/** Um mapa falso: troca o lugar dito pelo endereco combinado (ou devolve o que foi dito) e guarda o que recebeu. */
export class ScriptedPlaces {
  readonly calls: Array<{ said: string }> = [];
  readonly addresses = new Map<string, string>();

  async resolve(said: string): Promise<string> {
    this.calls.push({ said });
    return this.addresses.get(said) ?? said;
  }
}

/** Os arquivos de skills e agentes em memoria: `write` guarda o texto e lembra o que foi escrito. */
export class FakeAgentFiles {
  readonly written: Array<{ path: string; text: string }> = [];
  constructor(readonly texts: Map<string, string> = new Map()) {}
  read(path: string) {
    const text = this.texts.get(path);
    if (text === undefined) throw new AgentFileNotFoundError(path);
    return { path, text };
  }
  async write(path: string, text: string) {
    this.texts.set(path, text);
    this.written.push({ path, text });
    return [];
  }
}

/** Tudo de um pedido por passos montado em memoria, com o pedido `r1` ja em andamento. */
export function setupRequest(prompt = "pedido", sqlOutcome?: ScopedSqlOutcome) {
  // O mesmo banco em memoria para tarefas, artefatos e series: a serie gera ocorrencias de verdade nele.
  const database = new InMemoryTaskDatabase();
  const taskRepository = new InMemoryTaskRepository(database);
  const artifactRepository = new InMemoryArtifactRepository(database.artifacts);
  const recurrences = new InMemoryRecurrenceRepository(database);
  const artifactBuilder = new ArtifactBuilder(new InMemoryWorkoutCatalog());
  const repositories = { tasks: taskRepository, subtasks: database, artifacts: artifactRepository, recurrences };
  const batchWriter = new InMemoryEntityBatchWriter(repositories, database.derivations);
  const createTask = new CreateTaskUseCase(taskRepository, artifactRepository, artifactBuilder, batchWriter, () => NOW);
  const kit = { database, taskRepository, artifactRepository, artifactBuilder, batchWriter, createTask };
  const store = new InMemoryRequestStore(() => NOW, kit.database);
  const gateway = new ScriptedStructuredGateway();
  const runner = new RequestAgentRunner(gateway, { thoughts: store, clock: () => NOW });
  // Como o pedido que acabou de chegar: ainda sem destino. `addStep` o desdobra e ele passa a `running`.
  const request = store.seed({ id: "r1", prompt, status: "preparing" });
  const sql = new StubScopedSqlQuery(sqlOutcome);
  const foodParsing = new ScriptedFoodParsing();
  const files = new FakeAgentFiles();
  const places = new ScriptedPlaces();
  const deps = { store, runner, batchWriter: kit.batchWriter, repositories, createTask: kit.createTask, places };
  return {
    ...kit, recurrences, repositories, store, gateway, runner, request, sql, foodParsing, files, places,
    worker: new RequestEntityWorker({ ...deps, sql, projects: new InMemoryProjectQuery() }),
    editWorker: new RequestEditWorker(deps),
    queryWorker: new RequestQueryWorker({ store, runner, sql, projects: new InMemoryProjectQuery() }),
    targetEditWorker: new RequestTargetEditWorker({ ...deps, foodParsing, artifactBuilder: kit.artifactBuilder, files }),
    editTargetWorker: new RequestEditTargetWorker({
      store, repositories, files, failureText: (code) => uiConfig.targetFailed[code],
    }),
    finalizer: () => new RequestFinalizer({ store, runner }),
  };
}

export async function addStep(
  ctx: ReturnType<typeof setupRequest>,
  id: string,
  agent: StepAgent,
  expected: "one" | "many" = "one",
  input?: NewStep["input"],
) {
  await ctx.store.beginSteps({ id: "r1" }, [{ id, agent, expected, input }]);
  return { requestId: "r1", stepId: id };
}

const ZERO_TOTALS = { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 };

/** O `data` de um alimento: pronto (com receita) ou ainda a espera dos nutrientes. */
export function foodData(description: string, status: "completed" | "pending" = "completed") {
  return {
    description, items: [], totals: ZERO_TOTALS, generation: { status },
    ...(status === "completed" ? { recipe: { source: "model", ingredients: [{ name: "arroz", quantity: "100 g" }], steps: ["Cozinhe."] }, nutritionSource: "model-estimate" } : {}),
  };
}
