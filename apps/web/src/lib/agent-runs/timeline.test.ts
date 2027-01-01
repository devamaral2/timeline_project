import { parseAgentRunUpdateData } from "@repo/contracts/agent-runs";
import type { AgentRunUpdateDto } from "@repo/contracts";
import { expect, test } from "vitest";
import { applyUpdates, emptyTimeline, spentOf } from "./timeline";

let next = 0;
const update = (type: string, data: unknown, seq = ++next): AgentRunUpdateDto => ({ seq, type, at: "2026-12-11T12:00:00.000Z", data });

test("uma conversa vira a lista de mensagens, na ordem, e o cursor e o ultimo seq", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("run.queued", { kind: "general-agent" }),
    update("message", { role: "user", text: "organize a semana" }),
    update("message", { role: "assistant", text: "Pronto." }),
  ]);
  expect(state.cursor).toBe(3);
  expect(state.entries.map((entry) => [entry.kind, entry.kind === "message" ? entry.role : "", entry.kind === "message" ? entry.text : ""])).toEqual([
    ["message", "user", "organize a semana"],
    ["message", "assistant", "Pronto."],
  ]);
});

test("atualizacao ja vista (a pagina e o stream se sobrepoem) nao entra duas vezes", () => {
  next = 0;
  const first = [update("message", { role: "user", text: "oi" }), update("message", { role: "assistant", text: "ola" })];
  const state = applyUpdates(applyUpdates(emptyTimeline(), first), [first[1], update("message", { role: "assistant", text: "mais" })]);
  expect(state.entries.map((entry) => (entry.kind === "message" ? entry.text : ""))).toEqual(["oi", "ola", "mais"]);
  expect(state.cursor).toBe(3);
});

test("lacuna no seq (o prompt do sistema nao sai) nao atrapalha", () => {
  const state = applyUpdates(emptyTimeline(), [update("message", { role: "user", text: "oi" }, 2), update("message", { role: "assistant", text: "ola" }, 5)]);
  expect(state.cursor).toBe(5);
  expect(state.entries).toHaveLength(2);
});

test("o texto que chega aos poucos aparece uma vez, e a mensagem do agente o substitui em vez de repeti-lo", () => {
  next = 0;
  const midway = applyUpdates(emptyTimeline(), [
    update("message", { role: "user", text: "oi" }),
    update("text", { delta: "Estou " }),
    update("text", { delta: "pensando" }),
  ]);
  expect(midway.pending).toBe("Estou pensando");
  const done = applyUpdates(midway, [update("message", { role: "assistant", text: "Estou pensando. Pronto." })]);
  expect(done.pending).toBe("");
  expect(done.entries.map((entry) => (entry.kind === "message" ? entry.text : ""))).toEqual(["oi", "Estou pensando. Pronto."]);
});

test("a resposta descartada leva o texto provisorio junto", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("text", { delta: "meio de frase" }), update("message.discarded", { stopReason: "error" })]);
  expect(state.pending).toBe("");
  expect(state.entries).toEqual([]);
});

test("recarregar no meio e continuar do cursor da o mesmo que ter visto tudo de uma vez", () => {
  next = 0;
  const all = [
    update("run.queued", { kind: "general-agent" }),
    update("message", { role: "user", text: "oi" }),
    update("text", { delta: "ola " }),
    update("text", { delta: "mundo" }),
    update("tool.started", { toolCallId: "t1", name: "create_task", args: {} }),
    update("tool.finished", { toolCallId: "t1", name: "create_task", isError: false }),
    update("message", { role: "assistant", text: "ola mundo" }),
    update("run.finished", { status: "succeeded", error: null }),
  ];
  const whole = applyUpdates(emptyTimeline(), all);
  const reloaded = applyUpdates(applyUpdates(emptyTimeline(), all.slice(0, 4)), all.slice(2));
  expect(reloaded).toEqual(whole);
});

test("uma ferramenta aparece rodando e depois concluida ou com erro, pelo toolCallId", () => {
  next = 0;
  const running = applyUpdates(emptyTimeline(), [update("tool.started", { toolCallId: "t1", name: "create_task", args: {} })]);
  expect(running.entries).toEqual([{ kind: "tool", seq: 1, toolCallId: "t1", name: "create_task", state: "running" }]);
  const done = applyUpdates(running, [
    update("tool.finished", { toolCallId: "t1", name: "create_task", isError: false }),
    update("tool.started", { toolCallId: "t2", name: "create_artifact", args: {} }),
    update("tool.finished", { toolCallId: "t2", name: "create_artifact", isError: true }),
  ]);
  expect(done.entries.map((entry) => (entry.kind === "tool" ? [entry.toolCallId, entry.state] : null))).toEqual([["t1", "done"], ["t2", "failed"]]);
});

test("a execucao que chama uma tool da tela, direto ou por um script, passa a usar o computador", () => {
  next = 0;
  const other = applyUpdates(emptyTimeline(), [update("tool.started", { toolCallId: "t1", name: "create_task", args: {} })]);
  expect(other.usesScreen).toBeUndefined();
  const browsing = applyUpdates(other, [update("tool.started", { toolCallId: "t2", name: "browser_navigate", args: { url: "https://example.com" } })]);
  expect(browsing.usesScreen).toBe(true);
  next = 0;
  const scripted = applyUpdates(emptyTimeline(), [update("tool.started", { toolCallId: "t1", name: "codemode", args: { code: "await browser_snapshot({})" } })]);
  expect(scripted.usesScreen).toBe(true);
});

test("o computador aparece enquanto liga ou espera vaga, some quando fica pronto, e o que nao ligou segue dito", () => {
  next = 0;
  const waiting = applyUpdates(emptyTimeline(), [update("computer.state", { state: "waiting", awake: 3, max: 3 })]);
  expect(waiting.computer).toEqual({ state: "waiting", awake: 3, max: 3 });
  expect(applyUpdates(waiting, [update("computer.state", { state: "ready" })]).computer).toBeUndefined();
  expect(applyUpdates(waiting, [update("run.finished", { status: "cancelled" })]).computer).toBeUndefined();

  next = 0;
  const failed = applyUpdates(emptyTimeline(), [update("computer.state", { state: "start_failed" }), update("run.finished", { status: "succeeded" })]);
  expect(failed.computer).toEqual({ state: "start_failed" });
});

test("a espera pela pessoa na tela aparece enquanto dura: some quando volta, quando a execucao acaba ou e retomada", () => {
  next = 0;
  const waiting = applyUpdates(emptyTimeline(), [update("screen.wait", { state: "waiting" })]);
  expect(waiting.waitingScreen).toBe(true);
  expect(applyUpdates(waiting, [update("screen.wait", { state: "resumed" })]).waitingScreen).toBeUndefined();
  expect(applyUpdates(waiting, [update("run.finished", { status: "cancelled" })]).waitingScreen).toBeUndefined();
  expect(applyUpdates(waiting, [update("run.resumed", { unansweredToolCalls: ["t1"] })]).waitingScreen).toBeUndefined();
});

test("o fim de uma ferramenta cujo inicio ficou numa tentativa anterior entra como uma linha so", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("tool.finished", { toolCallId: "t9", name: "list_tasks", isError: false, replayed: true })]);
  expect(state.entries).toEqual([{ kind: "tool", seq: 1, toolCallId: "t9", name: "list_tasks", state: "done" }]);
});

test("retomada, nova tentativa e lease vencido viram avisos; o que o runtime guarda so para si some", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("run.queued", { kind: "general-agent" }),
    update("run.started", { attempt: 1 }),
    update("job.lease_expired", { attempt: 1 }),
    update("run.retry", { attempt: 1, error: "queda" }),
    update("run.resumed", { unansweredToolCalls: ["t1"] }),
  ]);
  expect(state.entries.map((entry) => (entry.kind === "notice" ? entry.notice : null))).toEqual(["lease_expired", "retry", "resumed"]);
});

test("a atualizacao que fecha a execucao guarda o desfecho", () => {
  next = 0;
  expect(applyUpdates(emptyTimeline(), [update("run.finished", { status: "cancelled", error: null })]).finished).toEqual({ status: "cancelled", error: null });
  expect(applyUpdates(emptyTimeline(), [update("run.finished", { status: "failed", error: "sem modelo" })]).finished).toEqual({ status: "failed", error: "sem modelo" });
  expect(applyUpdates(emptyTimeline(), [update("message", { role: "user", text: "oi" })]).finished).toBeUndefined();
});

test("as tool messages (resultado de ferramenta) nao viram fala", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("message", { role: "tool", text: "{...}", toolName: "x", isError: false })]);
  expect(state.entries).toEqual([]);
  expect(state.cursor).toBe(1);
});

test("titulo, progresso, uso e quem respondeu entram no estado; o progresso some quando a execucao acaba", () => {
  next = 0;
  const midway = applyUpdates(emptyTimeline(), [
    update("title", { text: "Treino da semana" }),
    update("progress", { text: "Lendo a agenda" }),
    update("usage", { provider: "openrouter", model: "m1", inputTokens: 100, outputTokens: 20, costUsd: 0.01 }),
    update("usage", { inputTokens: 50, outputTokens: 5, costUsd: 0.005 }),
    update("answered.by", { provider: "openrouter", model: "m1", effort: "medium" }),
  ]);
  expect(midway.title).toBe("Treino da semana");
  expect(midway.progress).toBe("Lendo a agenda");
  expect(midway.usage).toEqual({
    provider: "openrouter",
    model: "m1",
    rounds: 2,
    inputTokens: 150,
    outputTokens: 25,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheWrite1hTokens: 0,
    cachedTokens: 0,
    costUsd: 0.015,
    savingsUsd: null,
    readSavingsUsd: null,
    writePremiumUsd: null,
    ttlSeconds: null,
    expiresAt: null,
    ttlKind: null,
  });
  expect(midway.answeredBy).toEqual({ provider: "openrouter", model: "m1", effort: "medium" });
  expect(applyUpdates(midway, [update("run.finished", { status: "succeeded" })]).progress).toBe("");
});

test("os passos abrem rodando e o fim atualiza a mesma linha, sem mudar a ordem", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("step.started", { id: "s1", agent: "query", label: "Consultando a agenda" }),
    update("step.started", { id: "s2", agent: "write", label: "Criando a tarefa" }),
    update("step.finished", { id: "s1", agent: "query", label: "Agenda consultada", status: "completed" }),
    update("step.finished", { id: "s2", errorCode: "conflict" }),
  ]);
  expect(state.entries.map((entry) => (entry.kind === "step" ? [entry.stepId, entry.label, entry.state, entry.errorCode] : null))).toEqual([
    ["s1", "Agenda consultada", "done", null],
    ["s2", "Criando a tarefa", "failed", "conflict"],
  ]);
});

test("a decisao do roteador e a fala entendida viram linhas do processo", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("routing.decision", { destination: "write", confidence: 0.91, latencyMs: 320, model: "jev" }),
    update("voice.parsed", { command: { kind: "create_task", name: "Treino" }, latencyMs: 410, model: "m2" }),
  ]);
  expect(state.entries).toEqual([
    { kind: "routing", seq: 1, destination: "write", confidence: 0.91, latencyMs: 320, model: "jev" },
    { kind: "voice", seq: 2, command: '{"kind":"create_task","name":"Treino"}', latencyMs: 410, model: "m2" },
  ]);
});

test("o que a execucao tocou nao se repete e criar seguido de alterar continua criado", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("entity.touched", { kind: "task", id: "t1", name: "Treino A", operation: "create" }),
    update("entity.touched", { kind: "artifact", id: "a1", name: "Notas", artifactType: "note", operation: "create" }),
    update("entity.touched", { kind: "task", id: "t1", name: "Treino A (forca)", operation: "update" }),
    update("entity.touched", { kind: "bogus", id: "x" }),
  ]);
  expect(state.touched).toEqual([
    { kind: "task", id: "t1", name: "Treino A (forca)", artifactType: null, operation: "create" },
    { kind: "artifact", id: "a1", name: "Notas", artifactType: "note", operation: "create" },
  ]);
});

test("o reducer le as formas que o contrato das atualizacoes define (o mesmo vocabulario que o worker grava)", () => {
  next = 0;
  const wire: [string, Record<string, unknown>][] = [
    ["title", { text: "Plano da semana" }],
    ["step.started", { id: "s1", agent: "query", label: "Agenda", status: "running" }],
    ["step.finished", { id: "s1", agent: "query", label: "Agenda", status: "completed" }],
    ["routing.decision", { destination: "agent", confidence: 0.8, answers: {}, latencyMs: 12, model: null, source: "fallback" }],
    ["voice.parsed", { command: { kind: "x" }, latencyMs: 5, model: "m" }],
    ["entity.touched", { kind: "task", id: "t1", name: "Treino", operation: "create", linkedTo: [] }],
    ["usage", { provider: "openrouter", model: "m", inputTokens: 10, outputTokens: 5, costUsd: 0.01 }],
    ["answered.by", { provider: "openrouter", model: "m", effort: "low" }],
    ["progress", { text: "Lendo a agenda" }],
  ];
  for (const [type, data] of wire) expect(parseAgentRunUpdateData(type, data)?.success, type).toBe(true);
  const state = applyUpdates(emptyTimeline(), wire.map(([type, data]) => update(type, data)));
  expect(state.title).toBe("Plano da semana");
  expect(state.progress).toBe("Lendo a agenda");
  expect(state.touched).toHaveLength(1);
  expect(state.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
  expect(state.answeredBy).toMatchObject({ model: "m", effort: "low" });
  expect(state.entries.map((entry) => entry.kind)).toEqual(["step", "routing", "voice", "round"]);
});

test("cada registro usage com cache vira uma rodada na timeline e acumula economia e expiracao", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [
    update("usage", {
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      round: 1,
      inputTokens: 12000,
      outputTokens: 200,
      cacheReadTokens: 10000,
      cacheWriteTokens: 1500,
      cacheWrite1hTokens: 1500,
      costUsd: 0.02,
      cacheSavingsUsd: 0.015,
      cacheReadSavingsUsd: 0.019,
      cacheWritePremiumUsd: 0.004,
      cacheTtlSeconds: 3600,
      cacheExpiresAt: "2026-12-11T13:00:00.000Z",
      cacheTtlKind: "guaranteed",
    }),
  ]);

  expect(state.usage).toMatchObject({
    rounds: 1,
    cacheReadTokens: 10000,
    cacheWriteTokens: 1500,
    cacheWrite1hTokens: 1500,
    cachedTokens: 11500,
    savingsUsd: 0.015,
    ttlSeconds: 3600,
    expiresAt: "2026-12-11T13:00:00.000Z",
    ttlKind: "guaranteed",
  });
  expect(state.entries).toHaveLength(1);
  expect(state.entries[0]).toMatchObject({ kind: "round", round: 1, cacheReadTokens: 10000 });
});

test("o contexto resumido vira uma linha do processo e a chamada do resumo nao e rodada", () => {
  next = 0;
  const wire: [string, Record<string, unknown>][] = [
    ["usage", { provider: "openrouter", model: "m", round: 1, inputTokens: 120_000, outputTokens: 100, costUsd: 0.3 }],
    ["compaction", { tokensBefore: 120_000, tokensAfter: 24_000, trigger: "auto" }],
    ["usage", { provider: "openrouter", model: "m", purpose: "compaction", inputTokens: 5000, outputTokens: 700, costUsd: 0.02 }],
    ["usage", { provider: "openrouter", model: "m", round: 2, inputTokens: 25_000, outputTokens: 50, costUsd: 0.05, afterCompaction: true }],
  ];
  for (const [type, data] of wire) expect(parseAgentRunUpdateData(type, data)?.success, type).toBe(true);

  const state = applyUpdates(emptyTimeline(), wire.map(([type, data]) => update(type, data)));

  expect(state.entries.map((entry) => entry.kind)).toEqual(["round", "compaction", "round"]);
  expect(state.entries[1]).toMatchObject({ kind: "compaction", tokensBefore: 120_000, tokensAfter: 24_000, trigger: "auto" });
  expect(state.entries[2]).toMatchObject({ kind: "round", round: 2, afterCompaction: true });
  expect(state.usage).toMatchObject({ rounds: 2, inputTokens: 145_000, outputTokens: 150 });
  // O resumo gasta, mas nao mexe nas rodadas nem na conta do cache: so o total da execucao o soma.
  expect(state.usage?.costUsd).toBeCloseTo(0.35, 6);
  expect(spentOf(state)).toMatchObject({ inputTokens: 150_000, outputTokens: 850 });
  expect(spentOf(state)?.costUsd).toBeCloseTo(0.37, 6);
});

test("o titulo nao vira rodada, e soma no total da execucao mesmo sem rodada nenhuma", () => {
  next = 0;
  const wire: [string, Record<string, unknown>][] = [
    ["usage", { provider: "openrouter", model: "barato", purpose: "title", inputTokens: 900, outputTokens: 20, costUsd: 0.01 }],
    ["usage", { provider: "anthropic", model: "m", round: 1, inputTokens: 14_000, outputTokens: 100, costUsd: 0.3 }],
  ];
  for (const [type, data] of wire) expect(parseAgentRunUpdateData(type, data)?.success, type).toBe(true);

  const title = applyUpdates(emptyTimeline(), [update(...wire[0]!)]);
  expect(title).toMatchObject({ entries: [], usage: null });
  expect(spentOf(emptyTimeline())).toBeNull();
  expect(spentOf(title)).toEqual({ inputTokens: 900, outputTokens: 20, costUsd: 0.01 });

  const state = applyUpdates(title, [update(...wire[1]!)]);
  expect(state.entries).toMatchObject([{ kind: "round", round: 1, model: "m", costUsd: 0.3 }]);
  expect(state.usage).toMatchObject({ rounds: 1, model: "m", inputTokens: 14_000 });
  expect(spentOf(state)).toMatchObject({ inputTokens: 14_900, outputTokens: 120 });
  expect(spentOf(state)?.costUsd).toBeCloseTo(0.31, 6);
});

test("uma atualizacao compaction sem os tamanhos nao quebra a lista", () => {
  next = 0;
  const state = applyUpdates(emptyTimeline(), [update("compaction", { trigger: "auto" })]);
  expect(state.entries).toEqual([]);
  expect(state.cursor).toBe(1);
});
