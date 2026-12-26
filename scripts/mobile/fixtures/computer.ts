/**
 * Fixtures do computador com tela (#443): as respostas de `GET /api/computer/screen`, `POST /api/computer/wake` e do bilhete, as
 * mensagens de controle do WebSocket, validadas pelos schemas do contrato, os textos da tela do web (`lib/computer`), a regra do
 * atalho (`usesComputerScreen`) e o que a leitura das updates do web (`applyUpdates`) diz do computador de uma execução.
 */
import {
  COMPUTER_SCREEN_PATH,
  COMPUTER_SCREEN_TICKET_PATH,
  computerScreenControlSchema,
  computerScreenStateSchema,
  SCREEN_PROTOCOL,
  SCREEN_TICKET_PROTOCOL_PREFIX,
  usesComputerScreen,
} from "../../../packages/contracts/src/computer-screen";
import { COMPUTER_WAKE_PATH, computerPowerStateSchema } from "../../../packages/contracts/src/computer-power";
import { agentRunUpdatesPageSchema, requestSchema } from "../../../packages/contracts/src/schemas";
import { applyUpdates, emptyTimeline } from "@/lib/agent-runs/timeline";
import { COMPUTER_TEXTS, controlText, waitingText } from "@/lib/computer/texts";
import { PERSONAL_PROJECT } from "./project";

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) => inputs.map((args) => ({ args, result: run(...args) }));

/** A conversa e a execução do turno aberto, que são ids diferentes. */
const CONVERSATION = "R00000000000000000000000C1";
const RUN = "RUN0000000000000000000000C1";

type Update = { seq: number; type: string; data: unknown };

const page = (updates: Update[], finished = false) =>
  agentRunUpdatesPageSchema.parse({ items: updates.map((update) => ({ ...update, at: "2026-12-04T13:00:00.000Z" })), cursor: updates.at(-1)?.seq ?? 0, finished });

const computerOf = (updates: Update[]) => {
  const timeline = applyUpdates(emptyTimeline(), page(updates).items);
  return { usesScreen: timeline.usesScreen === true, waitingScreen: timeline.waitingScreen === true, computer: timeline.computer ?? null };
};

const tool = (seq: number, name: string, args?: unknown): Update => ({ seq, type: "tool.started", data: { toolCallId: `t${seq}`, name, ...(args === undefined ? {} : { args }) } });
const power = (seq: number, data: Record<string, unknown>): Update => ({ seq, type: "computer.state", data });
const wait = (seq: number, state: string): Update => ({ seq, type: "screen.wait", data: { state } });

const SCREEN_UPDATES = [tool(1, "browser_navigate", { url: "https://exemplo.test" }), wait(2, "waiting")];

const turn = (status: "running" | "completed") => ({
  id: "turn-1",
  runId: RUN,
  route: "steps",
  status,
  text: "Entre no site de teste",
  createdAt: "2026-12-04T13:00:00.000Z",
  steps: [],
  entities: [],
});

/** A conversa do chat com um turno (aberto ou feito); o `id` do turno vem do teste, que sabe o que o app mandou. */
const conversation = (status: "running" | "completed") => {
  const parsed = requestSchema.parse({
    id: CONVERSATION,
    kind: "chat",
    route: "steps",
    status,
    title: "Entre no site de teste",
    text: "Entre no site de teste",
    project: PERSONAL_PROJECT,
    createdAt: "2026-12-04T13:00:00.000Z",
    updatedAt: "2026-12-04T13:00:00.000Z",
    steps: [],
    entities: [],
    ...(status === "completed" ? { message: "Entrei no site." } : {}),
    turns: [turn(status)],
  });
  return parsed;
};

export function computerFixtures(): Record<string, unknown> {
  return {
    "computer-texts": {
      texts: COMPUTER_TEXTS,
      waiting: cases(waitingText, [[undefined, undefined], [3, 3], [0, 1], [2, undefined]]),
      control: cases(controlText, [
        [{ state: "viewing" }],
        [{ state: "viewing", reason: "released" }],
        [{ state: "viewing", reason: "taken" }],
        [{ state: "viewing", reason: "expired" }],
        [{ state: "waiting" }],
        [{ state: "controlling" }],
      ]),
      contract: {
        screenPath: COMPUTER_SCREEN_PATH,
        ticketPath: COMPUTER_SCREEN_TICKET_PATH,
        wakePath: COMPUTER_WAKE_PATH,
        protocol: SCREEN_PROTOCOL,
        ticketPrefix: SCREEN_TICKET_PROTOCOL_PREFIX,
      },
    },
    "computer-screen-ready": computerScreenStateSchema.parse({ state: "ready" }),
    "computer-screen-starting": computerScreenStateSchema.parse({ state: "starting" }),
    "computer-screen-unreachable": computerScreenStateSchema.parse({ state: "unavailable", reason: "unreachable" }),
    "computer-screen-local-mode": computerScreenStateSchema.parse({ state: "unavailable", reason: "local_mode" }),
    "computer-screen-not-configured": computerScreenStateSchema.parse({ state: "unavailable", reason: "not_configured" }),
    "computer-power-running": computerPowerStateSchema.parse({ state: "running" }),
    "computer-power-waking": computerPowerStateSchema.parse({ state: "waking" }),
    "computer-power-waiting": computerPowerStateSchema.parse({ state: "waiting", awake: 3, max: 3 }),
    "computer-power-start-failed": computerPowerStateSchema.parse({ state: "start_failed" }),
    "computer-power-unmanaged": computerPowerStateSchema.parse({ state: "unmanaged" }),
    "computer-screen-ticket": { ticket: "abc123.segredo-de-teste" },
    "computer-control": Object.fromEntries(
      [
        ["waiting", { type: "control", state: "waiting" }],
        ["controlling", { type: "control", state: "controlling", token: "passe-de-teste" }],
        ["released", { type: "control", state: "viewing", reason: "released" }],
        ["taken", { type: "control", state: "viewing", reason: "taken" }],
        ["expired", { type: "control", state: "viewing", reason: "expired" }],
      ].map(([name, message]) => [name, computerScreenControlSchema.parse(message)]),
    ),
    "computer-screen-use": cases(usesComputerScreen, [
      ["browser_navigate"],
      ["desktop_click"],
      ["bash", { command: "ls" }],
      ["list_tasks"],
      ["codemode", { script: "await browser_snapshot()" }],
      ["codemode", { script: "await desktop_type ({ text: 'x' })" }],
      ["codemode", { script: "const a = 1;\nbrowser_click(a)" }],
      ["codemode", { script: "mybrowser_click(1)" }],
      ["codemode", { script: "sem chamada de browser_" }],
      ["browserless"],
    ]),
    "computer-run-model": [
      [tool(1, "list_tasks")],
      [tool(1, "browser_snapshot")],
      [tool(1, "codemode", { script: "await desktop_screenshot()" })],
      SCREEN_UPDATES,
      [...SCREEN_UPDATES, wait(3, "resumed")],
      [power(1, { state: "waking" })],
      [power(1, { state: "waiting", awake: 3, max: 3 })],
      [power(1, { state: "waking" }), power(2, { state: "ready" })],
      [power(1, { state: "waiting", awake: 1, max: 1 }), power(2, { state: "start_failed" })],
    ].map((updates) => ({ updates: page(updates), expected: computerOf(updates) })),
    "computer-run-updates-screen": page([power(1, { state: "waking" }), power(2, { state: "ready" }), tool(3, "browser_navigate"), wait(4, "waiting")]),
    "computer-run-updates-failed": page([power(1, { state: "start_failed" })], true),
    "computer-run-updates-finished": page([tool(1, "browser_navigate")], true),
    "computer-chat-accepted": { requestId: CONVERSATION },
    "computer-chat-running": conversation("running"),
    "computer-chat-done": conversation("completed"),
  };
}
