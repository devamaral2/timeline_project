/**
 * Fixtures do pedido de aprovação de escrita num serviço externo (ADR 0095): os pedidos como a API os entrega, validados por
 * `externalWriteRequestSchema`, os textos e as regras que o cartão do web usa (`lib/external-writes/texts.ts`) e a conversa
 * antes e depois do turno que continua sozinho (`continuation`), validada por `requestSchema`. A porta Kotlin é conferida
 * contra elas.
 */

import {
  alwaysAllowHint, awaitingApprovalText, DECISION_FAILED_TEXT, eyebrowText, isLongValue, LOAD_FAILED_TEXT, NOTHING_ALLOWED_TEXT,
  READ_OUTSIDE_WARNING, REPOSITORY_WARNINGS, statusText,
} from "../../../apps/web/src/lib/external-writes/texts";
import { externalWriteTraceEntry } from "../../../packages/contracts/src/agent-runs/external-write";
import { CONTINUATION_TEXT, continuationTurnId, EXTERNAL_WRITE_STATUSES, PUBLIC_REPOSITORY_CODE, UNKNOWN_REPOSITORY_VISIBILITY_CODE } from "../../../packages/contracts/src/external-writes";
import { externalWriteRequestListSchema, externalWriteRequestSchema, requestSchema } from "../../../packages/contracts/src/schemas";
import { PERSONAL_PROJECT } from "./project";

const at = (time: string) => `2026-12-20T${time}.000Z`;

const ALWAYS = { action: "Fazer o merge de um pull request", target: "ana/app" };
/** Um conteúdo de arquivo longo, que o cartão mostra recolhido e inteiro em "Ver tudo". */
const CONTENT = Array.from({ length: 12 }, (_, line) => `linha ${line + 1} de **arquivo** com [link](https://exemplo.com)`).join("\n");

type RequestInput = Record<string, unknown> & { id: string };

const write = (input: RequestInput) =>
  externalWriteRequestSchema.parse({
    runId: "run-1",
    threadId: "chat-1",
    service: "github",
    status: "pending",
    readOutside: false,
    createdAt: at("10:00:00"),
    action: "Fazer o merge de um pull request em ana/app (#7)",
    fields: [{ label: "Número do pull request", value: "7" }],
    ...input,
  });

const list = (...requests: unknown[]) => externalWriteRequestListSchema.parse({ requests });

const pending = write({ id: "w1", readOutside: true, alwaysAllow: ALWAYS, fields: [{ label: "Número do pull request", value: "7" }, { label: "Mensagem", value: CONTENT }] });
const decided = (status: string, detail?: string) => write({ ...pending, status, ...(detail ? { detail } : {}), alwaysAllow: ALWAYS });

/** Cada situação, com e sem o que o serviço (ou o código) disse, e o nome dela no web. */
const statuses = EXTERNAL_WRITE_STATUSES.flatMap((status) =>
  [undefined, "A execução que pediu isto foi cancelada. Nada foi enviado."].map((detail) => ({
    request: decided(status, detail),
    statusText: status === "pending" ? null : statusText(status, detail, "github"),
  })),
).concat({ request: write({ ...pending, status: "unknown", service: "outro", alwaysAllow: undefined }), statusText: statusText("unknown", undefined, "outro") });

const longValues = ["", "curto", "a".repeat(280), "a".repeat(281), "1\n2\n3\n4\n5\n6", "1\n2\n3\n4\n5\n6\n7"];

const texts = {
  eyebrow: eyebrowText("github"),
  eyebrowUnknown: eyebrowText("outro"),
  readOutside: READ_OUTSIDE_WARNING,
  warnings: REPOSITORY_WARNINGS,
  hint: alwaysAllowHint(ALWAYS),
  nothingAllowed: NOTHING_ALLOWED_TEXT,
  decisionFailed: DECISION_FAILED_TEXT,
  loadFailed: LOAD_FAILED_TEXT,
  counts: [1, 2, 5].map((count) => ({ count, text: awaitingApprovalText(count) })),
  long: longValues.map((value) => ({ value, long: isLongValue(value) })),
  continuationTurnId: continuationTurnId("run-1"),
};

const CONVERSATION = "chat-1";
const PHRASE = "Preciso do seu sim para continuar:\n- Fazer o merge de um pull request em ana/app (#7)\n\nAprove ou recuse no cartão. Nada foi enviado ao serviço, e responder por texto não aprova.";
const asked = {
  id: "message-1", runId: "run-1", route: "model", status: "waiting", text: "faça o merge do PR 7", createdAt: at("10:00:00"),
  steps: [], entities: [], message: PHRASE,
};

/** O rastro do turno que pediu: a escrita aprovada entra nele depois que o turno acaba, e a leitura seguinte já a traz. */
const traced = (outcome: "held" | "done") => ({
  ...asked,
  trace: {
    route: "model", status: "done", fields: [],
    entries: [externalWriteTraceEntry("run-1-write-1", at("10:00:05"), {
      toolCallId: "c1", service: "github", tool: "merge_pull_request", operation: "pull_request.merge", destination: { target: "ana/app", number: 7 },
      outcome, ...(outcome === "done" ? { authorizedBy: "approval" as const } : {}),
    })],
  },
});

const continuation = (input: Record<string, unknown>) => ({
  id: continuationTurnId("run-1"), runId: "run-2", route: "model", continuation: true, text: CONTINUATION_TEXT, createdAt: at("10:05:00"),
  steps: [], entities: [], ...input,
});

/** A conversa com o turno que pediu e, depois da decisão, o que continuou: o topo espelha o último. */
function conversation(...turns: Record<string, unknown>[]) {
  const top = turns[turns.length - 1];
  const { id, runId, continuation: _continuation, createdAt: _createdAt, finishedAt: _finishedAt, ...mirrored } = top;
  return requestSchema.parse({
    ...mirrored,
    id: CONVERSATION,
    turnId: id,
    kind: "chat",
    title: "faça o merge do PR 7",
    project: PERSONAL_PROJECT,
    createdAt: at("10:00:00"),
    updatedAt: at("10:05:00"),
    turns,
  });
}

const done = continuation({ status: "completed", finishedAt: at("10:05:09"), message: "Fiz o merge do pull request #7." });

/** Os pedidos que esperam a pessoa nas threads das fixtures `threads-schedule-list` e `thread-detail-schedule-repeat`. */
const waiting = list(
  write({ id: "p1", runId: "run-comum", threadId: "thread-comum" }),
  write({ id: "p2", runId: "run-diaria-2", threadId: "routine-diaria" }),
  write({ id: "p3", runId: "run-diaria-2", threadId: "routine-diaria", action: "Criar um repositório (ana/novo)" }),
);

export function externalWritesFixtures(): Record<string, unknown> {
  return {
    "external-writes-statuses": statuses,
    "external-writes-texts": texts,
    "external-writes-codes": { public: PUBLIC_REPOSITORY_CODE, unknown: UNKNOWN_REPOSITORY_VISIBILITY_CODE },
    /** Os três 409 das decisões (os textos são os de `external-writes.usecase.ts`): o aviso do repositório e o pedido já decidido. */
    "external-write-refusal-public": {
      error: "Este repositório é público: o agente poderá fazer isto nele sem perguntar. Confirme para liberar.",
      code: PUBLIC_REPOSITORY_CODE,
    },
    "external-write-refusal-unknown": {
      error: "Não deu para conferir se este repositório é público. Se for, o agente poderá fazer isto nele sem perguntar. Confirme para liberar.",
      code: UNKNOWN_REPOSITORY_VISIBILITY_CODE,
    },
    "external-write-refusal-stale": { error: "Este pedido já tinha sido decidido, e nada novo foi liberado." },
    "external-writes-empty": list(),
    "external-writes-pending": list(pending),
    "external-writes-approved": list(decided("approved")),
    "external-writes-done": list(decided("done", "Merge feito.")),
    "external-writes-rejected": list(decided("rejected")),
    "external-writes-expired": list(decided("expired")),
    "external-write-pending": pending,
    "external-write-approved": decided("approved"),
    "external-write-rejected": decided("rejected"),
    "external-writes-waiting": waiting,
    "external-writes-chat-asked": conversation(traced("held")),
    "external-writes-chat-continuation-running": conversation(traced("done"), continuation({ status: "running" })),
    "external-writes-chat-continuation-done": conversation(traced("done"), done),
    "external-writes-chat-continuation-failed": conversation(asked, continuation({ status: "failed", errorCode: "internal", finishedAt: at("10:05:09") })),
  };
}
