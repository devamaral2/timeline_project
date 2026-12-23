import { expect, test } from "vitest";
import {
  anchorRunIdOf, blockNumber, CONVERSATION_PAGE_SIZE, conversationStart, opensReading, replyOf, runAnchorId, threadConversationHref, threadKindLabel,
} from "./thread-conversation";

test("o link da conversa leva a thread, e a ancora leva a execucao pedida", () => {
  expect(threadConversationHref("u1", "t 1")).toBe("/u1/execucoes/threads/t%201/conversa");
  expect(threadConversationHref("u1", "t1", "r2")).toBe("/u1/execucoes/threads/t1/conversa#exec-r2");
  // "Responder" e o mesmo caminho com o foco no campo de mensagem (`?responder=1`, antes da ancora).
  expect(threadConversationHref("u1", "t1", "r2", { reply: true })).toBe("/u1/execucoes/threads/t1/conversa?responder=1#exec-r2");
  expect(threadConversationHref("u1", "t1", undefined, { reply: true })).toBe("/u1/execucoes/threads/t1/conversa?responder=1");
  expect(replyOf("?responder=1")).toBe(true);
  expect(replyOf("?outra=1")).toBe(false);
  expect(replyOf("")).toBe(false);
  expect(anchorRunIdOf("#exec-r2")).toBe("r2");
  expect(anchorRunIdOf("#exec-run%201")).toBe("run 1");
  expect(anchorRunIdOf("#outra")).toBeNull();
  expect(anchorRunIdOf("")).toBeNull();
  expect(runAnchorId("r2")).toBe("exec-r2");
});

test("so a thread de chat nao abre a leitura: ela vai ao chat", () => {
  expect(opensReading("chat")).toBe(false);
  for (const kind of ["routine", "local", "run"] as const) expect(opensReading(kind)).toBe(true);
});

test("o tipo da thread diz de onde ela veio; o pedido solto de deploy se chama Deploy", () => {
  expect(threadKindLabel("routine", [])).toBe("Rotina");
  // A conversa local se chama pelo programa que respondeu; a do modelo do computador, pelo nome dele.
  expect(threadKindLabel("local", [{ kind: "local-chat-turn" }], { program: "claude" })).toBe("Claude (local)");
  expect(threadKindLabel("local", [], { program: "opencode", model: "openai/gpt-x" })).toBe("OpenCode (local)");
  expect(threadKindLabel("local", [], { program: "codex" })).toBe("Codex (local)");
  expect(threadKindLabel("local", [], { program: "local-model", model: "qwen3-8b" })).toBe("qwen3-8b");
  expect(threadKindLabel("run", [{ kind: "general-agent" }])).toBe("Pedido solto");
  expect(threadKindLabel("run", [{ kind: "deploy" }])).toBe("Deploy");
});

test("a janela mostra as execucoes mais novas e cresce de dez em dez; uma ancora mais antiga a inclui", () => {
  expect(CONVERSATION_PAGE_SIZE).toBe(10);
  expect(conversationStart({ total: 4, pages: 1, anchorIndex: null })).toBe(0);
  expect(conversationStart({ total: 25, pages: 1, anchorIndex: null })).toBe(15);
  expect(conversationStart({ total: 25, pages: 2, anchorIndex: null })).toBe(5);
  expect(conversationStart({ total: 25, pages: 3, anchorIndex: null })).toBe(0);
  // A execucao pedida esta fora da primeira pagina: a janela abre ate ela, e a pessoa ainda pode pedir mais.
  expect(conversationStart({ total: 25, pages: 1, anchorIndex: 12 })).toBe(12);
  expect(conversationStart({ total: 25, pages: 2, anchorIndex: 12 })).toBe(5);
  expect(conversationStart({ total: 25, pages: 1, anchorIndex: 20 })).toBe(15);
});

test("o numero do bloco conta as execucoes que a API nao devolveu (so as 200 mais recentes vem)", () => {
  expect(blockNumber({ runCount: 3, loaded: 3, index: 1 })).toBe(2);
  expect(blockNumber({ runCount: 250, loaded: 200, index: 0 })).toBe(51);
  expect(blockNumber({ runCount: 250, loaded: 200, index: 199 })).toBe(250);
});
