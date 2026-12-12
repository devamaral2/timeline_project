import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentsStore, openAgentsDatabase, SCHEDULED_RUN_KIND } from "@repo/agents/store";
import type { Schedule, ScheduledTaskDto } from "@repo/contracts";
import { scheduledTaskSchema, scheduleSchema } from "@repo/contracts/schemas";
import { createSqliteTestContext, type SqliteTestContext } from "@repo/domain/testing";
import { sql } from "@repo/sqlite";
import { nextRuns } from "@repo/timeline";
import { expect } from "vitest";
import { createApiTestApp, type ApiTestApp } from "./create-api-test-app";

/**
 * O que os testes da tarefa agendada pela API em HTTP dividem (S26): a API de verdade sobre `app.db` e `agents.db`
 * temporarios, com o relogio da API controlado. Nao ha worker: quem varre e roda e do worker (`apps/worker`, testes
 * proprios); aqui `fire` faz o claim do que venceu e `finish` fecha a execucao como o worker fecharia, para o historico e
 * os status derivados terem de onde ler.
 */

const GATEWAY_KEY = "scheduled-api-gateway-key-0123456789abcdef";

/** Todo dia as 07:00 de Sao Paulo (10:00 UTC), a partir de um dia longe o bastante para o teste nao envelhecer. */
export const SCHEDULE: Schedule = {
  mode: "repeat", date: "2099-03-02", time: "07:00", frequency: "daily", interval: 1,
  weekdays: 0b0111110, monthDay: 2, expression: "0 7 * * 1-5", timeZone: "America/Sao_Paulo",
};

export const newUser = () => `scheduled-user-${randomUUID()}`;

export type ScheduledApi = Awaited<ReturnType<typeof startScheduledApi>>;

/** `clock` e o relogio da API para o agendamento; sem valor, o de verdade. */
export async function startScheduledApi(options: { clock?: () => Date; mcpOwner?: string } = {}) {
  const ctx: SqliteTestContext = await createSqliteTestContext();
  const dir = mkdtempSync(join(tmpdir(), "scheduled-api-"));
  const agentsPath = join(dir, "agents.sqlite");
  const store = new AgentsStore(openAgentsDatabase(agentsPath));
  const app: ApiTestApp = await createApiTestApp({
    API_DATABASE_PATH: ctx.path,
    AUTH_INTERNAL_SERVICE_KEY: GATEWAY_KEY,
    API_HOST: "0.0.0.0",
    AI_AUTOMATION: "off",
    AI_JOBS_POLL_MS: "60000",
    OPENROUTER_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    MCP_OWNER_USER_ID: options.mcpOwner ?? "",
  }, { clock: options.clock, agentsDatabasePath: agentsPath });

  async function call(method: string, path: string, userId: string, body?: unknown, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = {
      "x-auth-gateway-key": GATEWAY_KEY,
      "x-auth-user-id": userId,
      "x-auth-session-id": `session-${userId}`,
      ...extra,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${app.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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

  async function listed(userId: string): Promise<ScheduledTaskDto[]> {
    const response = await call("GET", "/api/requests/scheduled", userId);
    expect(response.status, JSON.stringify(response.json)).toBe(200);
    return response.json as unknown as ScheduledTaskDto[];
  }

  /** O que o varredor do worker faz com o horario vencido em `iso`: cria a execucao e avanca o proximo instante. */
  async function fire(iso: string): Promise<void> {
    await store.schedules.claimDue({
      now: new Date(iso),
      limit: 1000,
      advance: (row, now) => {
        const schedule = scheduleSchema.parse(row.schedule);
        return nextRuns(schedule, now, 1)[0] ?? null;
      },
    });
  }

  /** O que o worker faz ao fim da execucao: pega o job e o fecha com `status`. */
  async function finish(status: "succeeded" | "failed" | "cancelled", error = "falhou"): Promise<void> {
    for (;;) {
      const jobs = await store.jobs.claim([SCHEDULED_RUN_KIND], 50);
      if (jobs.length === 0) return;
      for (const job of jobs) {
        const fence = { jobId: job.id, fencingToken: job.fencingToken };
        await store.jobs.complete(fence, status === "failed" ? { status, error, retryable: false } : { status });
      }
    }
  }

  return {
    call,
    created,
    runNow,
    started,
    scheduled,
    listed,
    fire,
    finish,
    store,
    /** `app.db`, para o que a API nao mostra. */
    query: ctx.query,
    /** Apaga os dados, para os horarios de um teste nao vencerem no outro. */
    async reset(): Promise<void> {
      await store.database.execute(sql`DELETE FROM agent_runs`);
      await store.database.execute(sql`DELETE FROM agents`);
      await ctx.reset();
    },
    async close(): Promise<void> {
      await app.close();
      store.database.close();
      await ctx.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
