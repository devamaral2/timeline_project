/**
 * Fixtures da conversa com o modelo do computador, pedida pelo app (spec #524, ADR 0093): o corpo e a resposta de
 * `POST /api/ai/machines/{id}/turns` (validados pelos schemas do contrato), as recusas da API com o texto que o web diz de
 * cada uma (`lib/machines/local-turn.ts`), a escolha do modelo em que a conversa continua e as conversas `local-model` que o
 * chat abre: com o computador ligado (continua), com o turno rodando e o rascunho, com o turno que falhou e as que só se leem.
 */
import "../css-stub";
import { ApiRequestError } from "../../../apps/web/src/lib/api/client-request";
import { LOCAL_CHAT_NOTE, localSendFailureText, localTargetByName } from "../../../apps/web/src/lib/machines/local-turn";
import { COMPUTER_MODEL_TEXTS } from "../../../apps/web/src/lib/machines/model-texts";
import { MACHINE_TURN_ERROR_CODES, MACHINE_TURN_ERROR_MESSAGES } from "../../../packages/contracts/src/machine-turns";
import { machineDtoSchema, machineTurnAcceptedSchema, machineTurnInputSchema, requestSchema } from "../../../packages/contracts/src/schemas";
import { PERSONAL_PROJECT } from "./project";

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MESA = ID(1);
const ANTIGO = ID(3);
/** O id da mensagem (também o do turno e, na conversa nova, o da sessão no computador). */
const TURN_ID = ID(101);
const NOW = "2026-12-25T12:00:00.000Z";

const model = (id: string, name: string, state: "ready" | "available" = "ready") => ({
  id, name, company: "PrismML", companyId: "prism-ml", bytes: 2_556_640_128, ramGb: 8, description: null, fit: "good", state, downloadedBytes: null, failure: null, request: null,
});
const machine = (id: string, name: string, online: boolean, models: ReturnType<typeof model>[]) =>
  machineDtoSchema.parse({ id, name, os: "linux", appVersion: "0.5.0", programs: [], models, online, lastSeenAt: NOW });

/** Os computadores em que a conversa pode continuar: ligado com o modelo pronto, ligado sem ele, e desligado. */
const MACHINES = [
  machine(MESA, "mesa-linux", true, [model("bonsai-2-9b", "Bonsai 2 9B"), model("bonsai-2-4b", "Bonsai 2 4B", "available")]),
  machine(ANTIGO, "antigo", false, [model("bonsai-2-9b", "Bonsai 2 9B")]),
];

const turn = (patch: Record<string, unknown>) => ({
  id: TURN_ID, runId: "run-local-1", route: "local", status: "completed", text: "Quanto é 2 + 2?", createdAt: "2026-12-25T11:58:00.000Z",
  steps: [], entities: [], ...patch,
});

/** Uma conversa `local-model`: o topo espelha o último turno, e `localMachine` diz onde o histórico está. */
function localModel(overrides: Record<string, unknown> & { turns: ReturnType<typeof turn>[] }) {
  const last = overrides.turns[overrides.turns.length - 1];
  return requestSchema.parse({
    id: TURN_ID, kind: "chat", route: "local", status: last?.status, title: "Quanto é 2 + 2?", project: PERSONAL_PROJECT,
    createdAt: "2026-12-25T11:58:00.000Z", updatedAt: "2026-12-25T11:59:00.000Z", steps: [], entities: [],
    text: last?.text, turnId: last?.id, message: last?.message, draft: last?.draft, errorCode: last?.errorCode,
    local: { program: "local-model", model: "Bonsai 2 9B" },
    localMachine: { id: MESA, name: "mesa-linux", online: true },
    ...overrides,
  });
}

const DONE = turn({ finishedAt: "2026-12-25T11:58:30.000Z", message: "4." });

/** A razão que o computador escreve no turno que falhou (`message`), com o código `internal`. */
const FAILURE_REASON = "O computador não respondeu a tempo. A mensagem não foi processada: abra o app dele e envie de novo.";

export function machineTurnFixtures(): Record<string, unknown> {
  const refused = (kind: ConstructorParameters<typeof ApiRequestError>[0], status: number, code?: string) =>
    new ApiRequestError(kind, status, "POST", `/api/ai/machines/${MESA}/turns`, code);
  return {
    /** O corpo estrito do envio: sem `sessionId` na primeira mensagem, com ele nas seguintes. `projectId` o Android não manda. */
    "machine-turn-input": {
      first: machineTurnInputSchema.parse({ id: TURN_ID, modelId: "bonsai-2-9b", message: "Quanto é 2 + 2?" }),
      next: machineTurnInputSchema.parse({ id: ID(102), modelId: "bonsai-2-9b", message: "E 3 + 3?", sessionId: TURN_ID }),
    },
    /** A resposta 200: `created` é falso no reenvio do mesmo `id`. */
    "machine-turn-accepted": {
      created: machineTurnAcceptedSchema.parse({ requestId: TURN_ID, turnId: TURN_ID, created: true }),
      resent: machineTurnAcceptedSchema.parse({ requestId: TURN_ID, turnId: TURN_ID, created: false }),
      next: machineTurnAcceptedSchema.parse({ requestId: TURN_ID, turnId: ID(102), created: true }),
    },
    /** Os computadores da escolha da conversa. */
    "machine-turn-machines": { machines: MACHINES, catalog: [] },
    /** Cada recusa da API e o texto que o web dá a ela: o 404 da máquina, os 409 com `code` e as que não são da pessoa. */
    "machine-turn-errors": {
      codes: MACHINE_TURN_ERROR_CODES,
      messages: MACHINE_TURN_ERROR_MESSAGES,
      texts: [
        { name: "not_found", status: 404, text: localSendFailureText(refused("not_found", 404)) ?? null },
        ...MACHINE_TURN_ERROR_CODES.map((code) => ({ name: code, status: 409, code, text: localSendFailureText(refused("conflict", 409, code)) ?? null })),
        { name: "invalid_input", status: 400, text: localSendFailureText(refused("invalid_input", 400)) ?? null },
        { name: "sensitive_data", status: 400, code: "sensitive_data", text: localSendFailureText(refused("invalid_input", 400, "sensitive_data")) ?? null },
        { name: "unavailable", status: 503, text: localSendFailureText(refused("unavailable", 503)) ?? null },
      ],
      /** O corpo `{ error, code }` de cada 409, como a API o escreve. */
      bodies: MACHINE_TURN_ERROR_CODES.map((code) => ({ code, error: MACHINE_TURN_ERROR_MESSAGES[code] })),
    },
    /** O modelo em que a conversa continua: o pronto, no computador, pelo nome do último turno (`localTargetByName`). */
    "machine-turn-target": {
      machines: MACHINES,
      cases: [
        ["mesa-linux", MESA, "Bonsai 2 9B"],
        ["mesa-linux", MESA, "Bonsai 2 4B"],
        ["mesa-linux", MESA, "Outro modelo"],
        ["mesa-linux", MESA, undefined],
        ["antigo", ANTIGO, "Bonsai 2 9B"],
        ["removido", ID(9), "Bonsai 2 9B"],
      ].map(([name, machineId, modelName]) => ({
        name, machineId, model: modelName ?? null, target: localTargetByName(MACHINES, machineId as string, modelName as string | undefined) ?? null,
      })),
    },
    "machine-turn-texts": {
      note: LOCAL_CHAT_NOTE,
      pickerChoosable: COMPUTER_MODEL_TEXTS.pickerChoosable,
      samples: { pending: `${"Bonsai 2 9B"} respondendo no seu computador` },
    },
    /** A conversa `local-model` num computador ligado, o turno fechado: continua, no mesmo computador e modelo. */
    "chat-open-local-model": localModel({ turns: [DONE] }),
    /** O mesmo, com dois turnos: a conversa já tem histórico no computador. */
    "chat-open-local-model-two": localModel({
      turns: [
        DONE,
        turn({
          id: ID(102), runId: "run-local-2", text: "E 3 + 3?", createdAt: "2026-12-25T11:59:00.000Z", finishedAt: "2026-12-25T11:59:20.000Z",
          message: "6.",
        }),
      ],
    }),
    /** O turno aberto: o computador escreve aos poucos, e `draft` traz o texto até agora. */
    "chat-open-local-model-running": localModel({
      status: "running", message: undefined,
      turns: [turn({ status: "running", draft: "Dois mais dois", trace: undefined })],
    }),
    /** O turno que falhou: o motivo vem escrito pelo computador na `message`, com o código `internal`. */
    "chat-open-local-model-failed": localModel({
      status: "failed", errorCode: "internal", message: FAILURE_REASON,
      turns: [turn({ status: "failed", errorCode: "internal", message: FAILURE_REASON, finishedAt: "2026-12-25T12:00:00.000Z" })],
    }),
    /** O computador de origem está desligado: a conversa só se lê. */
    "chat-open-local-model-offline": localModel({
      localMachine: { id: ANTIGO, name: "antigo", online: false },
      turns: [DONE],
    }),
    /** O computador está ligado, mas já não tem o modelo do último turno pronto (ele só se lê). */
    "chat-open-local-model-gone": localModel({
      local: { program: "local-model", model: "Bonsai 2 4B" },
      turns: [DONE],
    }),
    /** Sem `localMachine` (a conversa de uma máquina que a API já não conhece): só se lê. */
    "chat-open-local-model-unknown": (({ localMachine: _gone, ...rest }) => rest)(localModel({ turns: [DONE] })),
  };
}
