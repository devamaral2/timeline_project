import { describe, expect, test } from "vitest";
import { readMeta, shapeOf, textOf } from "./request-shape";
import { errorCodeOf, modelErrorTextOf } from "./texts";

describe("shapeOf: quais execucoes sao pedido e como aparecem", () => {
  test.each([
    ["chat-turn", { route: "steps" }, { kind: "chat", route: "steps" }],
    ["chat-turn", { route: "model" }, { kind: "chat", route: "model" }],
    ["chat-turn", {}, { kind: "chat", route: "model" }],
    ["local-chat-turn", {}, { kind: "chat", route: "local" }],
    ["voice", {}, { kind: "request", route: "voice" }],
    ["entity-edit", {}, { kind: "request", route: "steps" }],
    ["food-generation", {}, { kind: "request", route: "food" }],
    ["agent-file-edit", {}, { kind: "request", route: "steps" }],
    ["scheduled-run", {}, { kind: "cron_run", route: "steps" }],
    ["save-content", {}, { kind: "save_content", route: "steps" }],
    ["transcription", {}, { kind: "save_content_with_transcription", route: "steps" }],
  ])("%s %j -> %j", (kind, payload, expected) => {
    expect(shapeOf({ kind, payload })).toEqual(expected);
  });

  test.each(["general-agent", "deploy", "transcription-format", "outro"])(
    "%s nao e um pedido",
    (kind) => {
      expect(shapeOf({ kind, payload: {} })).toBeUndefined();
    },
  );
});

describe("textOf", () => {
  test.each([
    ["chat-turn", { text: "oi" }, "oi"],
    ["entity-edit", { text: "renomeia" }, "renomeia"],
    ["voice", { transcript: "marcar dentista" }, "marcar dentista"],
    ["local-chat-turn", { message: "revisa" }, "revisa"],
    ["food-generation", { name: "Pão" }, "Pão"],
    ["agent-file-edit", { path: "hermes/agents/revisor.md", request: "seja mais curto" }, "seja mais curto"],
    ["chat-turn", {}, undefined],
    ["transcription", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
    ["save-content", { source: "daily-reading", title: "Um artigo" }, "Um artigo"],
  ])("%s %j -> %s", (kind, payload, expected) => {
    expect(textOf({ kind, payload }, undefined)).toBe(expected);
  });

  test("a execucao agendada usa a instrucao do agente", () => {
    expect(textOf({ kind: "scheduled-run", payload: {} }, { id: "a", name: "n", config: { instruction: "faça X" } })).toBe("faça X");
    expect(textOf({ kind: "scheduled-run", payload: {} }, undefined)).toBeUndefined();
  });
});

describe("readMeta", () => {
  test("le chave a chave: a invalida some e as outras ficam; a revisao ja nao e da meta, e da thread", () => {
    expect(readMeta({
      skipReview: false, bookmarked: "sim", situation: "reviewed", model: { provider: "ninguem" }, sessionId: "s1", localSessionId: "", extra: 1,
    })).toEqual({ sessionId: "s1" });
  });
});

describe("errorCodeOf", () => {
  test.each([
    ["cancelled", "qualquer coisa", "cancelled"],
    ["failed", "conflict", "conflict"],
    ["failed", "limit_reached: 21 tarefas agendadas", "limit_reached"],
    ["failed", "model_key_missing: Falta a chave do provedor Groq.", "model_key_missing"],
    ["failed", "model_key_refused: O provedor Groq recusou a sua chave.", "model_key_refused"],
    ["failed", "model_no_credit: Sem crédito.", "model_no_credit"],
    ["failed", "model_no_room: Não sobrou espaço.", "model_no_room"],
    ["failed", "model_retired: O modelo x saiu.", "model_retired"],
    ["failed", "ECONNRESET", "internal"],
    ["failed", null, "internal"],
    ["interrupted", null, "internal"],
    ["completed", "ruido", undefined],
    ["waiting", null, undefined],
    ["running", null, undefined],
  ] as const)("%s com erro %j -> %s", (status, error, expected) => {
    expect(errorCodeOf(status, error)).toBe(expected);
  });
});

test("os erros do modelo da pessoa saem com o texto que o worker escreveu; os outros nao", () => {
  expect(modelErrorTextOf("model_key_missing", "model_key_missing: Falta a chave do provedor Groq. Salve a chave em Configurações → Provedores.")).toBe(
    "Falta a chave do provedor Groq. Salve a chave em Configurações → Provedores.",
  );
  expect(modelErrorTextOf("conflict", "conflict: detalhe interno")).toBeUndefined();
  expect(modelErrorTextOf("internal", "ECONNRESET")).toBeUndefined();
});
