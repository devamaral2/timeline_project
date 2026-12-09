import { randomUUID } from "node:crypto";
import type { RequestDto, Schedule, ScheduledTaskDto } from "@repo/contracts";
import { requestSchema, scheduledTaskSchema } from "@repo/contracts/schemas";
import { expect, vi } from "vitest";
import { openRouterStream } from "../infrastructure/pi/testing/openrouter-stream";
import type { PiHooks } from "../server/request-workers";
import { createSqliteTestContext, type SqliteTestContext } from "../infrastructure/persistence/testing/sqlite-test-context";
import { createApiTestApp, type ApiTestApp } from "./create-api-test-app";

/**
 * O que os testes da tarefa agendada pela API em HTTP dividem: a aplicacao com o SQLite de verdade, a fila andando na
 * mao e a IA simulada na saida da rede (o JEV de entrada e o modelo dos agentes dos passos).
 */

const GATEWAY_KEY = "scheduled-api-gateway-key-0123456789abcdef";
const realFetch = globalThis.fetch;

export const NOTHING = { tasks: [], artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [], query: null };

export const NEW_TASK = {
  kind: "common", status: "todo", priority: null, longRunning: null, startedAt: null, estimatedFinishAt: null, description: null,
};

/** Todo dia as 07:00 de Sao Paulo (10:00 UTC), a partir de um dia longe o bastante para o teste nao envelhecer. */
export const SCHEDULE: Schedule = {
  mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1,
  weekdays: 0b0111110, monthDay: 2, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

/**
 * Como o Hermes simulado termina mal: `refused` recusa o turno antes de recebe-lo; nos demais ele o recebe e depois
 * responde com falha (`failed`), o interrompe (`interrupted`) ou some sem dizer como acabou (`lost`).
 */
type HermesEnd = "refused" | "failed" | "interrupted" | "lost";

/** O que o stream do Hermes manda no fim; o `lost` acaba sem dizer nada. */
const HERMES_LAST_WORDS = { failed: { event: "run.failed" }, interrupted: { event: "run.interrupted" }, lost: {}, refused: {} };

export const newUser = () => `scheduled-user-${randomUUID()}`;

export type ScheduledApi = Awaited<ReturnType<typeof startScheduledApi>>;

/**
 * `clock` e o relogio da API para o agendamento; sem valor, o de verdade. `hermes` liga o Hermes, simulado como o resto
 * da IA; sem ele, o pedido que chega ao Hermes falha com o aviso de desligado. `mcpOwner` e o `MCP_OWNER_USER_ID`, vazio
 * por padrao para o teste nao herdar o do ambiente.
 */
export async function startScheduledApi(
  options: {
    clock?: () => Date; hermes?: boolean; mcpOwner?: string;
    /** Liga os agentes pi (`AGENT_RUNTIME=pi`) com os ganchos de teste: o provedor roteirizado e, se preciso, um perfil com outros tetos. */
    pi?: PiHooks;
    /** O runtime dos agentes; sem valor, `pi` com os ganchos do pi e `hermes` sem eles (a producao ate o ticket #334). */
    runtime?: "pi" | "hermes";
    /** Os jobs da fila: a validade do lease, em ms (`AI_JOBS_LEASE_MS`). */
    leaseMs?: number;
    /** O dono das integracoes (`AGENT_OWNER_USER_ID`): so ele usa os perfis e as ferramentas de e-mail e de WhatsApp. Vazio por padrao. */
    agentOwner?: string;
  } = {},
) {
  /**
   * O que a IA simulada responde: o destino que o JEV escolhe, o que o agente de escrita devolve e como acaba a execucao
   * entregue ao Hermes.
   */
  const ai: { route: "write" | "schedule" | "none"; entity: Record<string, unknown>; hermes: HermesEnd; jevCalls: number } = {
    /** Quantas vezes o JEV de entrada foi consultado. */
    jevCalls: 0,
    route: "write",
    entity: { ...NOTHING, tasks: [{ ...NEW_TASK, name: "Pagar o aluguel" }] },
    hermes: "failed",
  };

  function simulatedHermes(path: string): Response {
    if (path === "/v1/runs") {
      return ai.hermes === "refused" ? Response.json({}, { status: 400 }) : Response.json({ run_id: "run-simulado" });
    }
    if (path === "/v1/runs/run-simulado/events") return new Response(`data: ${JSON.stringify(HERMES_LAST_WORDS[ai.hermes])}\n\n`);
    return Response.json({}, { status: path.endsWith("/stop") ? 200 : 404 });
  }

  async function simulatedAi(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === "127.0.0.1") return realFetch(input, init);
    if (url.hostname === "hermes.simulado") return simulatedHermes(url.pathname);
    const body = JSON.parse(String(init?.body ?? "{}")) as { questions?: Record<string, unknown> };
    if (body.questions) {
      ai.jevCalls += 1;
      const answers = Object.fromEntries(Object.keys(body.questions).map((name) => {
        const choice = name === ai.route ? "yes" : "no";
        return [name, { type: "choice", choice, confidence: 0.99, probabilities: { [choice]: 0.99 } }];
      }));
      return Response.json({ model: "jev-simulado", answers });
    }
    if (url.hostname === "openrouter.ai") {
      // O pi chama o OpenRouter em stream (SSE), nao em uma resposta so.
      return openRouterStream(JSON.stringify(ai.entity));
    }
    throw new Error(`Chamada de rede nao simulada: ${url.hostname}`);
  }

  // Antes de subir a API: os clientes de IA guardam o `fetch` quando sao criados.
  vi.stubGlobal("fetch", simulatedAi);
  const ctx: SqliteTestContext = await createSqliteTestContext();
  const start = (): Promise<ApiTestApp> => createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: options.hermes ? "on" : "off",
    HERMES_URL: "http://hermes.simulado",
    HERMES_API_KEY: "hermes-simulado",
    AI_JOBS_POLL_MS: "60000",
    JEV_API_KEY: "jev-simulado",
    OPENROUTER_API_KEY: "openrouter-simulado",
    OPENROUTER_MODEL: "simulado/modelo",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    OPENCODE_GO_API_KEY: "",
    MCP_OWNER_USER_ID: options.mcpOwner ?? "",
    AGENT_OWNER_USER_ID: options.agentOwner ?? "",
    // Explicito nos dois casos: outra API do mesmo processo de teste pode ter deixado o outro valor no ambiente.
    AGENT_RUNTIME: options.runtime ?? (options.pi ? "pi" : "hermes"),
    ...(options.leaseMs ? { AI_JOBS_LEASE_MS: String(options.leaseMs) } : {}),
  }, options);
  let app = await start();

  async function call(method: string, path: string, userId: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = {
      "x-auth-gateway-key": GATEWAY_KEY,
      "x-auth-user-id": userId,
      "x-auth-session-id": `session-${userId}`,
      ...extra,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await realFetch(`${app.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, json: (text ? JSON.parse(text) : undefined) as Record<string, unknown> };
  }

  async function created(userId: string, patch: Record<string, unknown> = {}): Promise<string> {
    const response = await call("POST", "/api/requests/scheduled", userId, {
      name: "Resumo da manhã", description: "Anote o que preciso fazer hoje.", schedule: SCHEDULE, ...patch,
    });
    expect(response.status, JSON.stringify(response.json)).toBe(201);
    return response.json.taskId as string;
  }

  const runNow = (userId: string, taskId: string, extra: Record<string, string> = {}) =>
    call("POST", `/api/requests/scheduled/${taskId}/runs`, userId, undefined, extra);

  async function started(userId: string, taskId: string): Promise<string> {
    const response = await runNow(userId, taskId);
    expect(response.status, JSON.stringify(response.json)).toBe(202);
    return response.json.runId as string;
  }

  async function scheduled(userId: string, taskId: string): Promise<ScheduledTaskDto> {
    const response = await call("GET", `/api/requests/scheduled/${taskId}`, userId);
    expect(response.status, JSON.stringify(response.json)).toBe(200);
    expect(scheduledTaskSchema.safeParse(response.json).error).toBeUndefined();
    return response.json as unknown as ScheduledTaskDto;
  }

  async function request(userId: string, id: string): Promise<RequestDto> {
    const response = await call("GET", `/api/requests/${id}`, userId);
    expect(response.status).toBe(200);
    expect(requestSchema.safeParse(response.json).error).toBeUndefined();
    return response.json as unknown as RequestDto;
  }

  const tracked = async (userId: string) =>
    (await call("GET", "/api/tasks/tracked", userId)).json as unknown as { id: string; status: string }[];

  /** Uma passada so pela fila: roda o que esta pronto, e o que isso enfileirar fica para a proxima. */
  async function pass(): Promise<void> {
    await app.runtime.jobs.tick();
    await app.runtime.jobs.idle();
  }

  /** Anda a fila ate nao sobrar job: despacho, passos e finalizacao sao jobs separados. */
  async function drain(): Promise<void> {
    for (let count = 0; count < 20; count += 1) {
      await pass();
      const { rows } = await ctx.query<{ total: number }>("SELECT count(*) AS total FROM jobs WHERE status IN ('queued', 'running')");
      if (Number(rows[0]?.total) === 0) return;
    }
    throw new Error("A fila nao esvaziou");
  }

  return {
    ai,
    call,
    created,
    runNow,
    started,
    scheduled,
    request,
    tracked,
    drain,
    pass,
    /** Os pedidos como a API os recebe, sem passar pela rota (que consulta a lista de modelos pela rede). */
    get operations() {
      return app.runtime.requestOperations;
    },
    /** A fila unica da API em uso (muda quando o servidor reinicia). */
    get jobs() {
      return app.runtime.jobs;
    },
    /** Leitura e escrita direta no banco, para o que a API nao mostra. */
    query: ctx.query,
    /** A nova tentativa que a tarefa agendada espera; `null` quando nao espera nenhuma. */
    async retryOf(taskId: string): Promise<unknown> {
      const { rows } = await ctx.query<{ retry: string | null }>("SELECT data->'$.retry' AS retry FROM tasks WHERE id = $1", [taskId]);
      return JSON.parse(rows[0]?.retry ?? "null") as unknown;
    },
    /** O worker morre com os jobs que estao na fila ate acabarem as tentativas: na proxima passada eles sao abandonados. */
    exhaustQueuedJobs: () => ctx.query("UPDATE jobs SET attempts = 4 WHERE status = 'queued'"),
    /** Apaga os dados, para os horarios de um teste nao vencerem no outro. */
    reset: () => ctx.reset(),
    /** A varredura das tarefas vencidas que o relogio da API faria sozinho. */
    sweep: () => app.runtime.dueScheduledTasks.execute(),
    /** O servidor fora do ar e de volta, sobre o mesmo banco; `meanwhile` roda com ele desligado. */
    async restart(meanwhile: () => void = () => {}): Promise<void> {
      await app.close();
      meanwhile();
      app = await start();
    },
    async close(): Promise<void> {
      await app.close();
      await ctx.stop();
      vi.unstubAllGlobals();
    },
  };
}
