import type { AgentTraceDto } from "@repo/contracts";
import { expect, test, vi } from "vitest";
import { claudeCodeEnvFrom } from "./claude-code-env";
import { ClaudeCodeAgent, ClaudeCodeError, type ClaudeCodeTurnInput } from "./claude-code-agent";
import type { ClaudeCodeStatus } from "./claude-code-probe";
import type { ClaudeAgentSdk } from "./claude-code-sdk";

type Message = Record<string, unknown>;

const SUBSCRIBED: ClaudeCodeStatus = {
  available: true,
  subscription: "max",
  models: [
    { id: "default", name: "Padrão", efforts: ["low", "medium", "high"], fast: false, ultracode: false },
    { id: "haiku", name: "Haiku", efforts: ["low", "medium", "high"], fast: false, ultracode: false },
    { id: "big", name: "Big", efforts: ["low", "medium", "high", "xhigh", "max"], fast: true, ultracode: true },
    { id: "tiny", name: "Tiny", efforts: [], fast: false, ultracode: false },
  ],
  commands: [],
};

const success = (result: string, extra: Message = {}): Message => ({
  type: "result", subtype: "success", is_error: false, result, num_turns: 2, total_cost_usd: 0.0123,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: { "claude-haiku-5-5": {} }, ...extra,
});

/** Um Agent SDK falso: cada `query` toca a proxima lista de mensagens (ou lanca o erro dela). */
function fakeSdk(...runs: (Message[] | Error)[]) {
  const query = vi.fn(() => {
    const run = runs.shift() ?? [];
    return (async function* () {
      if (run instanceof Error) throw run;
      for (const message of run) yield message;
    })();
  });
  return { sdk: async () => ({ query }) as unknown as ClaudeAgentSdk, query };
}

function agent(sdk: () => Promise<ClaudeAgentSdk>, status: ClaudeCodeStatus = SUBSCRIBED) {
  return new ClaudeCodeAgent({
    owner: "dono",
    system: "Prompt do app.",
    agenda: { url: "http://localhost:3010/mcp", token: "mcp-token" },
    env: () => claudeCodeEnvFrom({ ANTHROPIC_API_KEY: "", NODE_ENV: "development" }),
    sdk,
    status: { status: async () => status },
  });
}

function input(overrides: Partial<ClaudeCodeTurnInput> = {}): ClaudeCodeTurnInput {
  return {
    selection: { provider: "claude_code", model: "haiku", effort: "low" },
    text: "o que tenho amanhã?",
    context: "Agora: terça.",
    signal: new AbortController().signal,
    ...overrides,
  };
}

test("o turno vira rastro e resposta: pensamento, ferramenta da agenda com o nome em portugues, modelo, tokens e custo", async () => {
  const { sdk, query } = fakeSdk([
    { type: "system", subtype: "init", session_id: "sess-1", model: "claude-haiku-5-5" },
    { type: "assistant", parent_tool_use_id: null, message: { content: [
      { type: "thinking", thinking: "Ver a agenda de amanhã." },
      { type: "tool_use", id: "toolu_1", name: "mcp__braid__list_agenda_tasks", input: { day: "amanhã" } },
    ] } },
    { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: "[]" }] }] } },
    // O que um subagente faz fica fora do rastro.
    { type: "assistant", parent_tool_use_id: "toolu_9", message: { content: [{ type: "tool_use", id: "toolu_sub", name: "Bash", input: {} }] } },
    { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Nada amanhã." }] } },
    success("Nada amanhã."),
  ]);
  const onSession = vi.fn(async () => {});
  const traces: AgentTraceDto[] = [];

  const reply = await agent(sdk).chat(input({ onSession, onTrace: (trace) => traces.push(trace) }));

  expect(reply.text).toBe("Nada amanhã.");
  expect(onSession).toHaveBeenCalledWith("sess-1");
  expect(reply.trace.status).toBe("done");
  expect(reply.trace.entries.filter((entry) => entry.kind === "tool").map((entry) => [entry.id, entry.label, entry.status])).toEqual([
    ["toolu_1", "Listou a agenda", "done"],
  ]);
  expect(reply.trace.fields).toEqual(expect.arrayContaining([
    { label: "Modelo", value: "claude-haiku-5-5" },
    { label: "Provedor", value: "Claude Code (assinatura)" },
    { label: "Custo estimado (USD)", value: "0.0123" },
  ]));
  expect(traces.length).toBeGreaterThan(0);

  const options = (query.mock.calls[0] as unknown as [{ prompt: string; options: Record<string, unknown> }])[0];
  expect(options.prompt).toBe("o que tenho amanhã?");
  expect(options.options).toMatchObject({
    model: "haiku",
    effort: "low",
    permissionMode: "auto",
    disallowedTools: ["AskUserQuestion"],
    allowedTools: ["mcp__braid"],
    sessionId: expect.any(String),
    mcpServers: { braid: { type: "http", url: "http://localhost:3010/mcp", headers: { authorization: "Bearer mcp-token", "x-braid-model-provider": "anthropic", "x-braid-model": "haiku" } } },
  });
  expect(options.options).not.toHaveProperty("resume");
  // O ambiente do processo filho nunca leva a chave da Anthropic da API.
  expect(options.options.env).not.toHaveProperty("ANTHROPIC_API_KEY");
});

test("com o modelo padrao o claude escolhe o dele; um comando local responde com a saida dele", async () => {
  const { sdk, query } = fakeSdk([
    { type: "system", subtype: "init", session_id: "sess-2", model: "claude-opus-5-5" },
    { type: "system", subtype: "local_command_output", content: "Context Usage\n12%" },
    success(""),
  ]);
  const reply = await agent(sdk).chat(input({ text: "/context", selection: { provider: "claude_code", model: "default", effort: "medium" } }));
  expect(reply.text).toBe("Context Usage\n12%");
  expect((query.mock.calls[0] as unknown as [{ options: Record<string, unknown> }])[0].options).not.toHaveProperty("model");
});

async function optionsOf(selection: ClaudeCodeTurnInput["selection"]) {
  const { sdk, query } = fakeSdk([success("ok")]);
  const reply = await agent(sdk).chat(input({ selection }));
  return { reply, options: (query.mock.calls[0] as unknown as [{ options: Record<string, unknown> }])[0].options };
}

test("o nivel, o Modo rapido e o Ultracode escolhidos chegam ao claude, pelas configuracoes da sessao", async () => {
  const { options } = await optionsOf({ provider: "claude_code", model: "big", effort: "xhigh", fast: true, ultracode: true });
  expect(options).toMatchObject({ model: "big", effort: "xhigh", settings: { fastMode: true, ultracode: true } });
});

test("sem as chaves na escolha elas vao desligadas, seja o que for que o dono tenha ligado no claude dele", async () => {
  const { options } = await optionsOf({ provider: "claude_code", model: "big", effort: "max" });
  expect(options).toMatchObject({ effort: "max", settings: { fastMode: false, ultracode: false } });
});

test("o que o modelo nao aceita nao vai: o nivel efetivo, nenhuma chave, e nenhum nivel num modelo sem esforco", async () => {
  const limited = await optionsOf({ provider: "claude_code", model: "haiku", effort: "max", fast: true, ultracode: true });
  expect(limited.options).toMatchObject({ effort: "high", settings: { fastMode: false, ultracode: false } });
  expect(limited.reply.trace.fields).toEqual(expect.arrayContaining([{ label: "Esforço", value: "Alto" }]));

  const none = await optionsOf({ provider: "claude_code", model: "tiny", effort: "medium" });
  expect(none.options).not.toHaveProperty("effort");
  expect(none.reply.trace.fields.map((field) => field.label)).not.toContain("Esforço");
});

test("o turno seguinte retoma a sessao; se ela sumiu, comeca outra em vez de falhar a conversa", async () => {
  const { sdk, query } = fakeSdk(
    new Error("No conversation found with session ID: sess-old"),
    [{ type: "system", subtype: "init", session_id: "sess-new", model: "m" }, success("Oi de novo.")],
  );
  const onSession = vi.fn(async () => {});
  const reply = await agent(sdk).chat(input({ resume: "sess-old", onSession }));
  expect(reply.text).toBe("Oi de novo.");
  const calls = query.mock.calls as unknown as [{ options: Record<string, unknown> }][];
  expect(calls[0]?.[0].options).toMatchObject({ resume: "sess-old" });
  expect(calls[1]?.[0].options).not.toHaveProperty("resume");
  expect(onSession).toHaveBeenCalledWith("sess-new");
});

test("o erro do Claude Code ou a falta de login viram falha do pedido com o motivo", async () => {
  const failed = fakeSdk([{ ...success(""), subtype: "error_during_execution", is_error: true, errors: ["Rate limit"] }]);
  await expect(agent(failed.sdk).chat(input())).rejects.toThrow(new ClaudeCodeError("Rate limit"));

  const off = fakeSdk([]);
  await expect(agent(off.sdk, { available: false, reason: "Sem login." }).chat(input())).rejects.toThrow("Sem login.");
  expect(off.query).not.toHaveBeenCalled();
});

test("quem observa recebe, em dados e na ordem, a mensagem do assistente, cada ferramenta que comecou e terminou, e a resposta traz o modelo e o consumo", async () => {
  const { sdk } = fakeSdk([
    { type: "system", subtype: "init", session_id: "sess-3", model: "claude-haiku-5-5" },
    { type: "assistant", parent_tool_use_id: null, message: { content: [
      { type: "text", text: "Vou ver a agenda." },
      { type: "tool_use", id: "toolu_1", name: "mcp__braid__list_agenda_tasks", input: { day: "amanhã" } },
    ] } },
    { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: "falhou" }] } },
    // Subagente: fora do que se observa.
    { type: "assistant", parent_tool_use_id: "toolu_9", message: { content: [{ type: "tool_use", id: "toolu_sub", name: "Bash", input: {} }] } },
    { type: "user", parent_tool_use_id: "toolu_9", message: { content: [{ type: "tool_result", tool_use_id: "toolu_sub", content: "x" }] } },
    { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Nada amanhã." }] } },
    success("Nada amanhã."),
  ]);
  const seen: unknown[] = [];

  const reply = await agent(sdk).chat(input({
    observer: {
      assistantMessage: (message) => void seen.push(["message", message]),
      toolStarted: (call) => void seen.push(["started", call]),
      toolFinished: (result) => void seen.push(["finished", result]),
    },
  }));

  expect(seen).toEqual([
    ["message", { text: "Vou ver a agenda.", toolCalls: [{ id: "toolu_1", name: "mcp__braid__list_agenda_tasks" }] }],
    ["started", { id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", input: { day: "amanhã" } }],
    ["finished", { id: "toolu_1", name: "mcp__braid__list_agenda_tasks", label: "Listou a agenda", isError: true }],
    ["message", { text: "Nada amanhã.", toolCalls: [] }],
  ]);
  expect(reply).toMatchObject({ model: "claude-haiku-5-5", costUsd: 0.0123, usage: { calls: 2, input: 100, output: 20 } });
});

test("a recusa de quem observa (o lease perdido) para o turno: o erro dele sobe como veio, sem virar falha do Claude Code", async () => {
  const lost = new Error("lease perdido");
  const turnWith = (signal: AbortSignal) => {
    const { sdk } = fakeSdk([
      { type: "system", subtype: "init", session_id: "sess-4", model: "m" },
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }] } },
      success("nunca chega"),
    ]);
    return agent(sdk).chat(input({ signal, observer: { toolStarted: () => { throw lost; } } }));
  };

  // Com o sinal ainda de pe (o heartbeat nao notou o lease perdido) e com ele ja abortado: o mesmo erro.
  await expect(turnWith(new AbortController().signal)).rejects.toBe(lost);
  await expect(turnWith(AbortSignal.abort(lost))).rejects.toBe(lost);
});

/** Toca os ganchos `PreToolUse` que o agente entregou ao SDK, como o `claude` faz antes de rodar uma ferramenta. */
async function preToolUse(options: unknown, call: { tool_name: string; agent_id?: string }) {
  const matchers = (options as { hooks?: { PreToolUse?: { hooks: ((input: unknown, id: string, extra: unknown) => Promise<unknown>)[] }[] } }).hooks?.PreToolUse ?? [];
  const answers = [];
  for (const matcher of matchers) {
    for (const hook of matcher.hooks) {
      answers.push(await hook({ hook_event_name: "PreToolUse", tool_input: {}, ...call }, "toolu_1", { signal: new AbortController().signal }));
    }
  }
  return answers;
}

test("antes de cada ferramenta, tambem as de subagente, quem observa e avisado e o gancho nao decide permissao", async () => {
  const seen: string[] = [];
  let answers: unknown[] = [];
  const query = vi.fn(({ options }: { options: unknown }) => (async function* () {
    answers = [...(await preToolUse(options, { tool_name: "WebFetch" })), ...(await preToolUse(options, { tool_name: "Bash", agent_id: "sub-1" }))];
    yield success("ok");
  })());

  await agent(async () => ({ query }) as unknown as ClaudeAgentSdk).chat(input({ observer: { toolStarting: (name) => void seen.push(name) } }));

  expect(seen).toEqual(["WebFetch", "Bash"]);
  // `allow` passaria por cima do modo automatico: a resposta vazia deixa a permissao como estava.
  expect(answers).toEqual([{}, {}]);
});

test("se quem observa falha antes da ferramenta, ela e negada e o turno falha com o erro dele", async () => {
  const lost = new Error("lease perdido");
  let answers: unknown[] = [];
  const query = vi.fn(({ options }: { options: unknown }) => (async function* () {
    answers = await preToolUse(options, { tool_name: "WebFetch" });
    // O `claude` abortado lanca outra coisa, ou acaba sem dizer nada: o que sobe e o erro de quem observou.
    yield success("ok");
  })());

  const run = agent(async () => ({ query }) as unknown as ClaudeAgentSdk).chat(
    input({ observer: { toolStarting: () => Promise.reject(lost) } }),
  );

  await expect(run).rejects.toBe(lost);
  expect(answers).toEqual([{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: expect.any(String) } }]);
});
