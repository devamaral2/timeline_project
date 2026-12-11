import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { loadAgentProfile, type AgentProfile } from "../api-core/agents/agent-profile";
import { afterMs, callTool, fail, ScriptedPiProvider, say } from "../infrastructure/pi/testing/scripted-pi-provider";
import { newUser, SCHEDULE, startScheduledApi, type ScheduledApi } from "../testing/scheduled-api-kit";

/**
 * A tarefa agendada que aponta para um perfil de agente (spec #321, ticket #328, ADR 0038) pela API em HTTP: o campo
 * `agent`, a execucao que vai direto ao perfil (sem o JEV) e a sessao do pi que mora na tarefa agendada. O modelo e o
 * provedor roteirizado dentro do pi; a fila e o SQLite sao de verdade.
 */

const provider = new ScriptedPiProvider();
let api: ScheduledApi;
/** O que cada teste muda no perfil `entidades`: os tetos pequenos que o teste precisa. */
let tweak: Partial<AgentProfile> = {};

beforeAll(async () => {
  api = await startScheduledApi({
    pi: { configureRuntime: provider.configureRuntime, profile: (name) => ({ ...loadAgentProfile(name), ...tweak }) },
  });
}, 180_000);

afterAll(async () => {
  await api?.close();
});

beforeEach(async () => {
  await api.drain();
  await api.reset();
  api.ai.jevCalls = 0;
  provider.script();
  tweak = {};
});

describe("o campo agent", () => {
  test("a tarefa agendada guarda o perfil, o detalhe o mostra e a edição que não o manda o limpa", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { agent: "entidades" });

    expect(await api.scheduled(userId, taskId)).toMatchObject({ agent: "entidades" });

    // O formulário de edição lê a tarefa pelo detalhe comum: o cartão traz o perfil, para a edição não o apagar sem querer.
    expect((await api.call("GET", `/api/tasks/${taskId}`, userId)).json).toMatchObject({ kind: "cron", agent: "entidades" });

    // O PUT por inteiro substitui tudo: sem `agent`, a tarefa volta ao despacho de sempre.
    const current = await api.scheduled(userId, taskId);
    const edited = await api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, {
      name: current.name, description: current.description, schedule: current.schedule,
    });
    expect(edited.status).toBe(204);
    expect((await api.scheduled(userId, taskId)).agent).toBeUndefined();

    // Só o agendamento mantém o que está gravado, o perfil incluído.
    await api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, {
      name: current.name, description: current.description, schedule: current.schedule, agent: "entidades",
    });
    await api.call("PUT", `/api/requests/scheduled/${taskId}`, userId, { schedule: current.schedule });
    expect(await api.scheduled(userId, taskId)).toMatchObject({ agent: "entidades" });
  });

  test("um perfil que não existe, ou que ainda não roda como passo, é recusado na criação", async () => {
    const userId = newUser();
    // Todo perfil que existe roda como passo: o que sobra para recusar e o nome que nenhum perfil tem.
    for (const agent of ["inexistente", "perfil-sem-arquivo"]) {
      const response = await api.call("POST", "/api/requests/scheduled", userId, {
        name: "Rotina", description: "Faça algo.", agent, schedule: SCHEDULE,
      });
      expect(response.status, agent).toBe(400);
    }
  });
});

describe("a execução com agent", () => {
  test("vai direto ao perfil, sem consultar o JEV, e a resposta do agente é a da execução", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { agent: "entidades" });
    provider.script(say("Nada a registrar hoje."));

    const runId = await api.started(userId, taskId);
    await api.drain();

    expect(api.ai.jevCalls).toBe(0);
    const run = await api.request(userId, runId);
    expect(run).toMatchObject({ kind: "cron_run", status: "completed", agent: "entidades", message: "Nada a registrar hoje." });
    expect(run.steps.map((step) => [step.agent, step.status])).toEqual([["entidades", "completed"]]);
  });

  test("sem agent o despacho é o de hoje: o JEV é consultado", async () => {
    const userId = newUser();
    const taskId = await api.created(userId);
    provider.script(say("Nada."));
    await api.started(userId, taskId);
    await api.drain();

    expect(api.ai.jevCalls).toBe(1);
  });
});

describe("a sessão do pi da tarefa agendada", () => {
  test("mora na própria tarefa agendada e atravessa as execuções: a de hoje vê o que a de ontem fez", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { agent: "entidades" });

    provider.script(say("Ontem anotei o aluguel."));
    const first = await api.started(userId, taskId);
    await api.drain();
    provider.script(say("Hoje não repeti o aluguel."));
    const second = await api.started(userId, taskId);
    await api.drain();

    expect(await api.request(userId, second)).toMatchObject({ status: "completed", message: "Hoje não repeti o aluguel." });
    // A segunda execução recebeu a conversa da primeira.
    expect(provider.requests[0]?.messages.join("\n")).toContain("Ontem anotei o aluguel.");
    // A sessão é entrada da tarefa agendada; nenhuma execução tem entrada de sessão própria.
    const owners = await api.query<{ task_id: string; total: number }>(
      "SELECT task_id, count(*) AS total FROM task_entries WHERE kind = 'session' GROUP BY task_id");
    expect(owners.rows.map((row) => row.task_id)).toEqual([taskId]);
    expect(first).not.toBe(second);
  });
});

describe("o teto de tempo do perfil", () => {
  test("a execução agendada que passa do teto do perfil termina failed com o motivo", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { agent: "entidades" });
    // O teto da execução agendada é maior que o do turno de chat; aqui só ele é apertado.
    tweak = { scheduledTimeoutMs: 200, timeoutMs: 60_000 };
    provider.script(afterMs(1500, say("Cheguei tarde.")));

    const runId = await api.started(userId, taskId);
    await api.drain();

    const run = await api.request(userId, runId);
    expect(run).toMatchObject({ kind: "cron_run", status: "failed" });
    expect(run.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["entidades", "failed", "agent_timeout"]]);
    expect(run.message ?? "").not.toContain("Cheguei tarde.");
  });

  test("o turno de chat segue o teto do chat, não o da execução agendada", async () => {
    const userId = newUser();
    tweak = { timeoutMs: 200, scheduledTimeoutMs: 60_000 };
    api.ai.route = "write";
    provider.script(afterMs(1500, say("Cheguei tarde.")));

    const started = await api.call("POST", "/api/requests", userId, { userId, text: "anota uma reunião às 15h" });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    await api.drain();

    const chat = await api.request(userId, (started.json.id ?? started.json.requestId) as string);
    expect(chat.steps.map((step) => [step.agent, step.status, step.errorCode])).toEqual([["entidades", "failed", "agent_timeout"]]);
  });
});

/** O que `apply_changes` recebe para criar uma tarefa. */
const REUNIAO = {
  tasks: [{
    name: "Reunião", kind: "common", status: null, priority: null, longRunning: false, startedAt: "2099-03-02T15:00:00-03:00",
    estimatedFinishAt: null, description: null, tags: [], subtaskOf: null, foods: null, foodName: null,
  }],
  artifacts: [], series: [], taskEdits: [], artifactEdits: [], seriesEdits: [],
};

describe("a execução longa que morre no meio e volta", () => {
  const meetings = async () =>
    Number((await api.query<{ total: number }>("SELECT count(*) AS total FROM tasks WHERE name = 'Reunião' AND actor = 'human'")).rows[0]?.total);

  /**
   * O worker some com o job de uma execução agendada que acabou de gravar a reunião: o job fica `running` com o lease, sem
   * ninguem. Devolve o id da execucao. `crashWindow` apaga tambem o resultado da ferramenta e o que veio depois da
   * sessao: o worker caiu entre gravar a reuniao e o pi gravar na sessao que a ferramenta voltou.
   */
  async function workerDiesAfterWriting(userId: string, crashWindow: boolean): Promise<{ runId: string; taskId: string }> {
    const taskId = await api.created(userId, { agent: "entidades" });
    provider.script(callTool("apply_changes", REUNIAO), afterMs(1500, say("Registrei a reunião.")));
    const runId = await api.started(userId, taskId);
    await api.pass();
    await api.jobs.tick();
    await vi.waitFor(async () => expect(await meetings()).toBe(1), { timeout: 5000 });
    const running = await api.query<{ id: string }>("SELECT id FROM jobs WHERE status = 'running'");
    expect(running.rows).toHaveLength(1);
    api.jobs.abort(running.rows.map((row) => row.id));
    await api.jobs.idle();

    if (crashWindow) {
      await api.query(`DELETE FROM task_entries WHERE kind = 'session' AND task_id = $1 AND id >= (
        SELECT min(id) FROM task_entries WHERE kind = 'session' AND task_id = $1 AND data->'message'->>'role' = 'toolResult')`, [taskId]);
    }
    // O lease vence e a recuperacao devolve o job a fila.
    await api.query("UPDATE jobs SET lease_until = '2000-01-01T00:00:00.000Z' WHERE status = 'running'");
    await api.jobs.store.recover();
    await api.query("UPDATE jobs SET available_at = '2000-01-01T00:00:00.000Z' WHERE status = 'queued'");
    return { runId, taskId };
  }

  test("volta, continua a sessão com um prompt de continuação, termina, e a reunião existe uma vez só", async () => {
    const userId = newUser();
    const { runId } = await workerDiesAfterWriting(userId, false);
    provider.script(say("Reunião já registrada, terminei."));

    await api.drain();

    expect(await meetings()).toBe(1);
    expect(await api.request(userId, runId)).toMatchObject({ status: "completed", message: "Reunião já registrada, terminei." });
    const resumed = provider.requests[0]?.messages.join("\n") ?? "";
    expect(resumed).toContain("interrompida");
    // A sessão tem o que ela já tinha feito: a chamada e o resultado.
    expect(resumed).toContain("apply_changes");
    expect(resumed).toContain("written");
  });

  test("o job que morreu antes de a sessão guardar o resultado repete a chamada pela chave, sem gravar de novo", async () => {
    const userId = newUser();
    const { runId } = await workerDiesAfterWriting(userId, true);
    provider.script(say("Reunião já registrada, terminei."));

    await api.drain();

    // A chamada que ficou sem resultado na sessão voltou com o resultado de antes, e nada foi gravado outra vez.
    expect(await meetings()).toBe(1);
    expect(await api.request(userId, runId)).toMatchObject({ status: "completed", message: "Reunião já registrada, terminei." });
    const resumed = provider.requests[0]?.messages.join("\n") ?? "";
    expect(resumed).toContain("written");
    expect(resumed).not.toContain("No result provided");
    const calls = await api.query<{ total: number }>(
      "SELECT count(*) AS total FROM task_entries WHERE kind = 'result' AND data->>'type' = 'tool_call'");
    expect(Number(calls.rows[0]?.total)).toBe(1);
  });
});

describe("a nova tentativa depois de agir", () => {
  test("a execução com agent que gravou e falhou ganha nova tentativa: a sessão mostra o que ela já fez", async () => {
    const userId = newUser();
    const taskId = await api.created(userId, { agent: "entidades" });
    provider.script(callTool("apply_changes", REUNIAO), fail("provedor fora do ar"));

    const runId = await api.started(userId, taskId);
    await api.drain();

    expect(await api.request(userId, runId)).toMatchObject({ status: "failed" });
    expect(await api.retryOf(taskId)).toMatchObject({ attempt: 2 });
  });
});

// Antes do teste do lease, que sobe uma segunda API: o `close` dela desfaz o `fetch` simulado desta.
describe("o worker que perdeu o job antes de agir", () => {
  const meetings = async () =>
    Number((await api.query<{ total: number }>("SELECT count(*) AS total FROM tasks WHERE name = 'Reunião' AND actor = 'human'")).rows[0]?.total);
  const scheduledTasks = async () =>
    Number((await api.query<{ total: number }>("SELECT count(*) AS total FROM tasks WHERE kind = 'cron'")).rows[0]?.total);

  /**
   * O passo do agente esta rodando e o modelo ainda "pensa" (`after`): o job sai das maos do worker (outro worker o
   * pegou, ou o pedido foi cancelado) e so entao o modelo pede a escrita. Devolve quando o worker terminou.
   */
  async function losesJobBeforeActing(userId: string, loss: string, script: Parameters<ScriptedPiProvider["script"]>): Promise<void> {
    api.ai.route = "none";
    provider.script(...script);
    const started = await api.call("POST", "/api/requests", userId, { userId, text: "anota uma reunião às 15h e agenda" });
    expect(started.status, JSON.stringify(started.json)).toBeLessThan(300);
    await api.pass();
    await api.jobs.tick();
    await vi.waitFor(async () => {
      const running = await api.query<{ kind: string }>("SELECT kind FROM jobs WHERE status = 'running'");
      expect(running.rows.map((row) => row.kind)).toEqual(["request-step"]);
    }, { timeout: 5000 });
    // O modelo ja foi chamado e ainda "pensa": a ferramenta so e pedida depois do `after`.
    await vi.waitFor(() => expect(provider.requests.length).toBeGreaterThan(0), { timeout: 5000 });
    await api.query(loss);
    await api.jobs.idle();
    // O job que ficou com o "outro worker" nunca termina: sai da fila para o teste seguinte.
    await api.query("UPDATE jobs SET status = 'cancelled' WHERE status IN ('queued', 'running')");
  }

  const LOSSES = {
    "o lease passou para outro worker": "UPDATE jobs SET lease_token = 'outro-worker' WHERE status = 'running'",
    "o pedido foi cancelado": "UPDATE jobs SET status = 'cancelled' WHERE status = 'running'",
  };

  for (const [name, loss] of Object.entries(LOSSES)) {
    test(`apply_changes nao grava quando ${name}`, async () => {
      await losesJobBeforeActing(newUser(), loss, [afterMs(800, callTool("apply_changes", REUNIAO)), say("Registrei.")]);

      expect(provider.requests.length).toBeGreaterThan(0);
      expect(await meetings()).toBe(0);
    });

    test(`create_scheduled_task nao cria a tarefa agendada quando ${name}`, async () => {
      const rule = { name: "Resumo", instruction: "Resuma meus e-mails.", mode: "repeat", frequency: "daily", time: "07:00" };
      await losesJobBeforeActing(newUser(), loss, [afterMs(800, callTool("create_scheduled_task", rule)), say("Criei.")]);

      expect(provider.requests.length).toBeGreaterThan(0);
      expect(await scheduledTasks()).toBe(0);
    });
  }
});

describe("o lease do job do agente", () => {
  test("é renovado enquanto a sessão roda, mesmo depois de um lote gravado: a execução longa não é pega por outro worker", async () => {
    // O lease mínimo é de 3 s e o job o renova a cada terço dele; a execução dura bem mais que um lease, depois de gravar.
    const slow = await startScheduledApi({ pi: { configureRuntime: provider.configureRuntime }, leaseMs: 3000 });
    try {
      const userId = newUser();
      const taskId = await slow.created(userId, { agent: "entidades" });
      provider.script(callTool("apply_changes", REUNIAO), afterMs(4500, say("Registrei a reunião.")));
      const runId = await slow.started(userId, taskId);

      const finished = slow.drain();
      // Uma recuperação a cada 0,5 s, como a do laço da fila: só devolve à fila o job cujo lease venceu.
      const sweeping = setInterval(() => void slow.jobs.store.recover(), 500);
      await finished;
      clearInterval(sweeping);

      const attempts = await slow.query<{ attempts: number }>("SELECT attempts FROM jobs WHERE kind = 'request-step'");
      expect(attempts.rows.map((row) => Number(row.attempts))).toEqual([1]);
      expect(await slow.request(userId, runId)).toMatchObject({ status: "completed", message: "Registrei a reunião." });
    } finally {
      await slow.close();
    }
  }, 30_000);
});

describe("com os agentes pi desligados", () => {
  test("a tarefa agendada com agent é recusada na criação, e sem agent segue como sempre", async () => {
    const hermes = await startScheduledApi();
    try {
      const userId = newUser();
      const refused = await hermes.call("POST", "/api/requests/scheduled", userId, {
        name: "Rotina", description: "Faça algo.", agent: "entidades", schedule: SCHEDULE,
      });
      expect(refused.status).toBe(400);
      expect(String(refused.json.error)).toContain("não está disponível");
      expect(await hermes.created(userId)).toEqual(expect.any(String));
    } finally {
      await hermes.close();
    }
  }, 60_000);
});
