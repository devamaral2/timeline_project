/**
 * A capability `codemode` (TDD item 7, ADR 0054): a tool `codemode(code)` roda um script que chama as tools das outras
 * capabilities ativas como funcoes `async`, na sandbox do `@earendil-works/pi-codemode`. Partes portadas, com a origem:
 *  - `@earendil-works/pi-coding-agent@1.9.1`, `dist/extensions/codemode/execute.js` (MIT): o formato da saida (`formatOutput`,
 *    `joinAdjacentText`), o corte pelo orcamento de tokens (`truncateOutput`), `formatError` e o limite de memoria da VM. O
 *    codemode do worker nao usa o SDK do pi (ADR 0052): so a sandbox. Sem arquivo para derramar a saida inteira, o corte so avisa.
 *  - os helpers e o manifesto, do toolcraft (`helpers.ts` e `provenance.ts`).
 */
import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import { loadPi } from "@repo/agents";
import { ASK_USER_TOOL } from "../../chat-turn/ask-user/ask-user";
import type { CapabilityWithWrites } from "../capabilities/write-tools";
import { CODEMODE_HELPERS_PROMPT, formatClipsLine, formatHelperCollisionWarning, injectCodemodeHelpers, stripClipMarkers } from "./helpers";
import { type CodemodeOutputItem, type CodemodeTool, loadPiCodemode } from "./pi-codemode";
import {
  formatProvenanceManifest,
  leavesOf,
  type NestedCallProvenance,
  type OutputLeaf,
  summarizeArgs,
  summarizeErrorText,
} from "./provenance";

export const CODEMODE_CAPABILITY = "codemode";
export const CODEMODE_TOOL = "codemode";

/** A VM roda na thread do worker: sem teto de memoria um script descontrolado derrubaria todas as execucoes (4 GiB de wasm32). */
const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
/** O teto do prazo de um script: o `timeout_ms` que ele pede acima disto vale isto. */
export const MAX_SCRIPT_TIMEOUT_MS = 5 * 60_000;
/** Quantos scripts rodam ao mesmo tempo no processo inteiro: cada sandbox pode ocupar `MEMORY_LIMIT_BYTES`. */
export const MAX_CONCURRENT_SCRIPTS = 2;
/** O mesmo orcamento do pi para a saida de um script. */
const DEFAULT_MAX_OUTPUT_TOKENS = 10_000;
const CHARS_PER_TOKEN = 4;
/** As declaracoes de todas as tools entram no prompt ate este tamanho; acima disso so os nomes entram e o script le `ALL_TOOLS`. */
const DEFAULT_DECLARATIONS_BUDGET_CHARS = 24_000;

export interface CodemodeCall {
  toolName: string;
  args: Record<string, unknown>;
}

export interface CodemodeCapabilityOptions {
  /** As capabilities ativas da execucao, menos o `codemode`: de onde vem as tools que o script chama. */
  capabilities: readonly CapabilityWithWrites[];
  /**
   * Chamado antes de cada chamada de dentro do script, como o `beforeToolCall` e para a chamada direta: devolve o motivo para
   * recusar (o comando barrado do `bash` do coder, fase 9) ou `undefined`. Sem ele, o script passaria por fora da trava.
   */
  guard?(call: CodemodeCall): string | undefined | Promise<string | undefined>;
  /** A pasta onde o `$keep` grava os arquivos desta chamada do codemode; sem ela (sem o workspace) o `$keep` diz o que falta. */
  keepDir?(toolCallId: string): string | undefined;
  declarationsBudgetChars?: number;
  timeoutMs?: number;
  /** O teto do prazo, so para os testes: fora deles e `MAX_SCRIPT_TIMEOUT_MS`. */
  maxTimeoutMs?: number;
  /** Com o box: enquanto uma chamada da tela espera a pessoa (#438), o prazo do script para de correr. */
  screenWait?: { readonly waiting: boolean };
  manifest?: { maxCallLines?: number; maxValueLines?: number };
}

const DOCS = `Tool ${CODEMODE_TOOL}: runs a JavaScript script that calls your other tools as async functions, so several calls, their joins and their filters happen in one step and only the script's output reaches you. Use it to batch independent calls (Promise.all / Promise.allSettled), to chain them, or to filter a large result instead of reading it all. It is not for one simple call.
- The script is the body of an async function: top-level await and \`return <value>\` work. Call a tool as \`await tools.<name>(args)\` (or \`tools["<name>"](args)\`). A tool resolves to its text result as one string; a failed call rejects with its error text, so use try/catch or $settled.
- Output: \`text(value)\`, \`console.log\`, and the returned value. Only that reaches you, so print what you need and nothing else. \`ALL_TOOLS\` lists the tools. An optional first line \`// @options: {"max_output_tokens": 2000, "timeout_ms": 30000}\` sets the output budget and the deadline; the deadline is capped at ${MAX_SCRIPT_TIMEOUT_MS} ms, whatever you ask. Only ${MAX_CONCURRENT_SCRIPTS} scripts run at a time: yours may wait for its turn.
- \`store(key, value)\` and \`load(key)\` keep JSON values between scripts of THIS run only; they are lost if the run is resumed. Never rely on them for anything you cannot rebuild.
- Tools that write to the app's tasks, artifacts, projects, series or schedules, and ask_user, cannot be called from a script: call them directly, one at a time (each is visible and idempotent). The script may read, never write, the domain.
- A resumed run repeats the whole script, and each inner call carries the key <runId>:<toolCallId>:<n> (n in call order), so a repeated call returns the same result; do not put side effects in a script that you would not accept running twice.
${CODEMODE_HELPERS_PROMPT}
- The result ends with a <codemode_provenance> manifest: each inner call as "#n tool args status size", and for each value of the result the call it came from ("$.field = value <- #n"; "ambiguous" when two calls returned the same data; "computed by the script" when no call did). Check it before you trust a value: a label that points to the wrong call is a mixed-up script.`;

type Json = Record<string, unknown>;
type CodemodeResult = Awaited<ReturnType<InstanceType<Awaited<ReturnType<typeof loadPiCodemode>>["InlineCodemodeSandbox"]>["execute"]>>;

/** A vez dos scripts: quem chega com todas ocupadas espera na fila, e o cancelamento da execucao o tira dela. */
function createScriptSlots(size: number) {
  let free = size;
  const queue: (() => void)[] = [];
  const pass = () => {
    const next = queue.shift();
    if (next) next();
    else free += 1;
  };
  return {
    /** Ocupa uma vez e devolve como solta-la; soltar de novo nao faz nada. */
    async acquire(signal: AbortSignal | undefined): Promise<() => void> {
      if (signal?.aborted) throw cancellationOf(signal);
      if (free > 0) free -= 1;
      else {
        await new Promise<void>((resolve, reject) => {
          const give = () => {
            signal?.removeEventListener("abort", leave);
            resolve();
          };
          const leave = () => {
            queue.splice(queue.indexOf(give), 1);
            reject(cancellationOf(signal as AbortSignal));
          };
          signal?.addEventListener("abort", leave, { once: true });
          queue.push(give);
        });
      }
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        pass();
      };
    },
  };
}

const scriptSlots = createScriptSlots(MAX_CONCURRENT_SCRIPTS);

function cancellationOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error("The run was cancelled");
}

function textOf(content: readonly { type: string; text?: string }[]): string {
  const text = content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
  const images = content.filter((block) => block.type === "image").length;
  return images > 0 ? `${text}${text ? "\n" : ""}[${images} image${images === 1 ? "" : "s"} omitted]` : text;
}

function valueText(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
}

/**
 * A saida do script em ordem: `text()` e o valor devolvido numerados quando ha mais de um; as linhas de `console.*` vem depois
 * de tudo, num bloco so, para o modelo distinguir um do outro.
 */
function formatOutput(output: readonly CodemodeOutputItem[]): CodemodeOutputItem[] {
  const total = output.filter((item) => item.type === "text" && !item.console).length;
  const items: CodemodeOutputItem[] = [];
  const consoleLines: string[] = [];
  let index = 0;
  for (const item of output) {
    if (item.type === "image") items.push(item);
    else if (item.console) consoleLines.push(item.text);
    else {
      index += 1;
      items.push({ type: "text", text: total > 1 ? `==> text ${index}/${total} <==\n${item.text}` : item.text });
    }
  }
  if (consoleLines.length > 0) items.push({ type: "text", text: `<console_output>\n${consoleLines.join("\n")}\n</console_output>` });
  return items;
}

/** Junta os textos vizinhos num so, cada um numa linha propria. */
function joinAdjacentText(items: readonly CodemodeOutputItem[]): CodemodeOutputItem[] {
  const joined: CodemodeOutputItem[] = [];
  let parts: string[] = [];
  const flush = () => {
    if (parts.length > 0) joined.push({ type: "text", text: parts.join("\n") });
    parts = [];
  };
  for (const item of items) {
    if (item.type !== "text") {
      flush();
      joined.push(item);
    } else parts.push(item.text);
  }
  flush();
  return joined;
}

/** Acima do orcamento, o texto vira o comeco e o fim, com o aviso do corte; as imagens seguem. */
function truncateOutput(items: readonly CodemodeOutputItem[], maxTokens: number): { items: CodemodeOutputItem[]; truncated: boolean } {
  const texts = items.filter((item): item is Extract<CodemodeOutputItem, { type: "text" }> => item.type === "text").map((item) => item.text);
  const combined = texts.join("\n");
  const budget = maxTokens * CHARS_PER_TOKEN;
  if (texts.length === 0 || combined.length <= budget) return { items: [...items], truncated: false };
  const head = Math.floor(budget / 2);
  const tail = budget - head;
  const removed = combined.length - head - tail;
  const text = `Warning: truncated output (original token count: ${Math.ceil(combined.length / CHARS_PER_TOKEN)})\nTotal output lines: ${combined.split("\n").length}\n\n${combined.slice(0, head)}…${Math.ceil(removed / CHARS_PER_TOKEN)} tokens truncated…${combined.slice(combined.length - tail)}\n\n[The full output was not saved: print less, or filter in the script.]`;
  return { items: [{ type: "text", text }, ...items.filter((item) => item.type === "image")], truncated: true };
}

function formatError(error: { kind: string; name?: string; message: string; stack?: string }, calls: readonly NestedCallProvenance[]): string {
  const head =
    error.kind === "script"
      ? (error.stack ?? `${error.name ?? "Error"}: ${error.message}`)
      : error.kind === "timeout"
        ? `Script timed out: ${error.message}`
        : error.kind === "aborted"
          ? `Script aborted: ${error.message}`
          : `Script sandbox failed: ${error.message}`;
  const made =
    calls.length === 0
      ? "No tool calls were made."
      : `Tool calls made before the failure (they are not undone): ${calls.map((call) => `${call.toolName} (${call.status})`).join(", ")}`;
  return `${head}\n\n${made}`;
}

/** O tique do prazo que para: curto o bastante para um `timeout_ms` pequeno. */
const DEADLINE_TICK_MS = 50;

/** O prazo do script contado aqui, e nao na sandbox, para o tempo em que `paused` diz sim nao contar. */
function pausableDeadline(limitMs: number, paused: () => boolean) {
  const expired = new AbortController();
  let ran = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    if (!paused()) ran += now - last;
    last = now;
    if (ran >= limitMs) expired.abort();
  }, DEADLINE_TICK_MS);
  return { signal: expired.signal, limitMs, stop: () => clearInterval(timer) };
}

function declared(tool: AnyAgentTool): CodemodeTool["inputSchema"] {
  return tool.parameters as CodemodeTool["inputSchema"];
}

/**
 * A capability `codemode`. Monta-se depois das outras: as tools que o script chama sao as das capabilities que recebe. Nao guarda
 * estado entre scripts nem entre execucoes (o worker nao guarda, ADR 0050): o `store()` de um script comeca vazio e o que ele
 * grava morre com ele. Um store que passasse de um script ao outro faria o script da retomada divergir do original, e a retomada
 * repete o script para devolver as mesmas chaves.
 */
export async function createCodemodeCapability(options: CodemodeCapabilityOptions): Promise<AgentCapability> {
  const codemode = await loadPiCodemode();
  const { ai } = await loadPi();
  const maxCallLines = options.manifest?.maxCallLines;
  const maxValueLines = options.manifest?.maxValueLines;

  interface Entry {
    tool: AnyAgentTool;
    /** Por que o script nao pode chamar a tool; ela continua existindo na VM so para o erro dizer o que fazer. */
    refusal?: string;
  }
  const entries: Entry[] = [];
  for (const capability of options.capabilities) {
    if (capability.name === CODEMODE_CAPABILITY) continue;
    for (const tool of capability.tools ?? []) {
      if (tool.name === CODEMODE_TOOL) continue;
      if (tool.name === ASK_USER_TOOL) {
        entries.push({ tool, refusal: `${tool.name} ends the turn with a question for the owner, so it cannot run inside a script: call it directly as a tool.` });
      } else if (capability.writeTools?.has(tool.name)) {
        // A escrita vem antes do `replay: never`: o erro diz onde a tool escreve (o app, um MCP externo), que e o que o modelo precisa.
        entries.push({ tool, refusal: `${tool.name} writes to ${capability.writesTo ?? "the app's domain"}, so it cannot run inside a script: call it directly as a tool (one call at a time, visible).` });
      } else if (tool.replay === "never") {
        // O laco nao repete uma tool assim depois de uma queda (o efeito pode ja ter acontecido); o script e repetido inteiro.
        entries.push({ tool, refusal: `${tool.name} is never replayed after a restart, so it cannot run inside a script (a resumed run repeats the script): call it directly as a tool.` });
      } else entries.push({ tool });
    }
  }

  const callable = entries.filter((entry) => !entry.refusal).map((entry) => entry.tool);
  const sandboxToolOf = (tool: AnyAgentTool): CodemodeTool => ({
    name: tool.name,
    description: tool.description,
    inputSchema: declared(tool),
    execute: () => undefined,
  });
  const declarations = codemode.renderDeclarations({ tools: callable.map(sandboxToolOf) });
  const budget = options.declarationsBudgetChars ?? DEFAULT_DECLARATIONS_BUDGET_CHARS;
  const listing =
    callable.length === 0
      ? undefined
      : declarations.length <= budget
        ? `Declarations of the tools a script can call:\n\`\`\`ts\n${declarations}\n\`\`\``
        : `Tools a script can call (too many to declare here; read their signatures with \`return ALL_TOOLS\`): ${callable.map((tool) => tool.name).join(", ")}`;
  const instruction = [DOCS, listing].filter(Boolean).join("\n\n");

  async function execute(toolCallId: string, params: unknown, signal: AbortSignal | undefined) {
    const { code: source } = (params ?? {}) as { code?: unknown };
    let parsed: ReturnType<PiCodemodeParse>;
    try {
      parsed = codemode.parseCodemodeSource(typeof source === "string" ? source : "");
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    }
    const injection = injectCodemodeHelpers(parsed.code, { keepDir: options.keepDir?.(toolCallId) });

    const calls: NestedCallProvenance[] = [];
    let issued = 0;

    const sandboxTools: CodemodeTool[] = entries.map(({ tool, refusal }) => ({
      name: tool.name,
      description: refusal ?? tool.description,
      inputSchema: declared(tool),
      execute: async (args, { signal: callSignal }) => {
        // O `n` e dado na emissao, nao no fim: a ordem do script, que a retomada repete, e nao a de quem termina primeiro.
        const sequence = ++issued;
        const record: NestedCallProvenance = { sequence, toolName: tool.name, argsSummary: summarizeArgs(args), status: "ok", bytes: 0, resultText: "" };
        calls.push(record);
        const fail = (status: "error" | "blocked", message: string): never => {
          record.status = status;
          record.resultText = message;
          record.bytes = Buffer.byteLength(message, "utf8");
          record.errorPreview = summarizeErrorText(message);
          throw new Error(message);
        };
        if (refusal) return fail("blocked", refusal);
        try {
          const reason = await options.guard?.({ toolName: tool.name, args: (args ?? {}) as Json });
          if (reason) return fail("blocked", reason);
          const validated = ai.validateToolArguments(tool as never, { type: "toolCall", id: `${toolCallId}:${sequence}`, name: tool.name, arguments: (args ?? {}) as never });
          const result = await tool.execute(`${toolCallId}:${sequence}`, validated, callSignal);
          const text = textOf(result.content as { type: string; text?: string }[]);
          record.resultText = text;
          record.bytes = Buffer.byteLength(text, "utf8");
          return text;
        } catch (error) {
          if (record.status !== "ok") throw error;
          return fail("error", error instanceof Error ? error.message : String(error));
        }
      },
    }));

    const limitMs = Math.min(parsed.options.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options.maxTimeoutMs ?? MAX_SCRIPT_TIMEOUT_MS);
    const { screenWait } = options;
    // A espera pela vez vem antes do prazo, que so conta o tempo do script rodando.
    const release = await scriptSlots.acquire(signal);
    let deadline: ReturnType<typeof pausableDeadline> | undefined;
    let result: CodemodeResult;
    try {
      // Um laco sem `await` continua parado pelo orcamento de interrupcoes da sandbox, com ou sem este prazo.
      deadline = screenWait
        ? pausableDeadline(limitMs, () => {
            // Parado esperando a pessoa devolver a tela, sem hora para acabar: a vez passa para o proximo (quem ja esperava
            // pela pessoa continua limitado pelas execucoes que o worker roda ao mesmo tempo).
            if (screenWait.waiting) release();
            return screenWait.waiting;
          })
        : undefined;
      const sandbox = new codemode.InlineCodemodeSandbox({
        tools: sandboxTools,
        timeoutMs: deadline ? Number.POSITIVE_INFINITY : limitMs,
        memoryLimitBytes: MEMORY_LIMIT_BYTES,
        wasm: codemode.loadQuickJSWasm(),
      });
      try {
        const stop = deadline ? AbortSignal.any(signal ? [signal, deadline.signal] : [deadline.signal]) : signal;
        result = await sandbox.execute(injection.code, { signal: stop, timeoutMs: deadline ? Number.POSITIVE_INFINITY : limitMs, store: {} });
      } finally {
        await sandbox.close();
      }
    } finally {
      deadline?.stop();
      release();
    }
    // O cancelamento da execucao nao e uma falha do script: quem cancelou diz o motivo.
    if (signal?.aborted) throw cancellationOf(signal);

    const output: CodemodeOutputItem[] = [...result.output];
    if (result.ok) {
      if (result.value !== undefined) output.push({ type: "text", text: valueText(result.value) });
    }
    const stripped = stripClipMarkers(output);
    const leaves: OutputLeaf[] = [];
    if (result.ok && result.value !== undefined) leavesOf("$", result.value, leaves);
    let textIndex = 0;
    for (const item of stripped.items) {
      if (item.type === "text" && !item.console) {
        textIndex += 1;
        // O valor devolvido ja entrou como `$`; so os `text()` anteriores a ele ganham o caminho `text[n]`.
        if (!(result.ok && result.value !== undefined && item === stripped.items[stripped.items.length - 1] && item.text === valueText(result.value))) leavesOf(`text[${textIndex}]`, item.text, leaves);
      }
    }

    const items = formatOutput(stripped.items);
    if (!result.ok) {
      // O prazo daqui chega a sandbox como um abort: quem le o erro precisa saber que foi o prazo.
      const error = deadline?.signal.aborted ? { kind: "timeout", message: `Execution timed out after ${deadline.limitMs} ms` } : result.error;
      items.push({ type: "text", text: `Script error:\n${formatError(error, calls)}` });
    }
    const budgetTokens = parsed.options.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
    const cut = truncateOutput(joinAdjacentText(items), budgetTokens);
    const body = joinAdjacentText(cut.items);

    const outputText = body.map((item) => (item.type === "text" ? item.text : "")).join("\n");
    const helperLines = [formatHelperCollisionWarning(injection.collisions), formatClipsLine(stripped.clips)].filter((line): line is string => line !== undefined);
    const manifest = formatProvenanceManifest({
      calls,
      codemodeSucceeded: result.ok,
      outputText,
      outputBytes: Buffer.byteLength(outputText, "utf8"),
      leaves,
      truncatedByMaxOutputTokens: cut.truncated,
      helperLines,
      maxCallLines,
      maxValueLines,
    });

    const header = `${result.ok ? "Script completed" : "Script failed"}\nOutput:\n`;
    if (!result.ok) throw new Error([header + outputText, manifest].filter(Boolean).join("\n"));
    return {
      content: [
        { type: "text" as const, text: header },
        ...body.map((item) => (item.type === "text" ? { type: "text" as const, text: item.text } : { type: "image" as const, data: item.data, mimeType: item.mimeType })),
        ...(manifest ? [{ type: "text" as const, text: manifest }] : []),
      ],
      details: { calls: calls.map(({ sequence, toolName, status }) => ({ sequence, toolName, status })) },
    };
  }

  const tool: AnyAgentTool = {
    name: CODEMODE_TOOL,
    label: "Codemode",
    description: "Run JavaScript that calls other tools as async functions (batch, chain or filter their results in one step).",
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "The script: the body of an async function; may start with a `// @options: {...}` line." } },
      required: ["code"],
    },
    execute: (toolCallId, params, signal) => execute(toolCallId, params, signal),
  };
  return { name: CODEMODE_CAPABILITY, tools: [tool], instruction };
}

type PiCodemodeParse = (typeof import("@earendil-works/pi-codemode", { with: { "resolution-mode": "import" } }))["parseCodemodeSource"];
