import { expect, test } from "vitest";
import type { RequestKind, RequestStatus } from "./request.dto";
import { agentRequestKindSchema, agentTaskStatusSchema, requestKindSchema, requestStatusSchema } from "../schemas";

// O que os clientes de hoje entendem: so estas palavras podem aparecer na leitura do pedido.
// Android (`TaskStatus.fromCode`), desktop e MCP leem o mesmo texto que `agentTaskStatusSchema` descreve.
test("RequestStatus: the seven strings the clients parse today, without the task-only ones", () => {
  expect(requestStatusSchema.options).toEqual(["queued", "running", "waiting", "completed", "failed", "cancelled", "interrupted"]);
  for (const status of requestStatusSchema.options) expect(agentTaskStatusSchema.safeParse(status).success).toBe(true);
  for (const gone of ["preparing", "starting", "rolled_back", "awaiting_transcription", "succeeded", "todo"]) {
    expect(requestStatusSchema.safeParse(gone).success).toBe(false);
  }
});

test("RequestKind: chat, request and the scheduled execution, all strings of today's request kinds", () => {
  expect(requestKindSchema.options).toEqual(["chat", "request", "cron_run"]);
  for (const kind of requestKindSchema.options) expect(agentRequestKindSchema.safeParse(kind).success).toBe(true);
  for (const gone of ["deploy", "cron", "save_content", "save_content_with_transcription", "search_request", "voice"]) {
    expect(requestKindSchema.safeParse(gone).success).toBe(false);
  }
});

test("the schemas and the exported types name the same values", () => {
  const statuses: readonly RequestStatus[] = requestStatusSchema.options;
  const kinds: readonly RequestKind[] = requestKindSchema.options;
  expect([statuses.length, kinds.length]).toEqual([7, 3]);
});
