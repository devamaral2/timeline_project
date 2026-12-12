import { expect, test } from "vitest";
import type { RequestKind, RequestStatus } from "./request.dto";
import { requestKindSchema, requestStatusSchema } from "../schemas";

// O que os clientes de hoje entendem: so estas palavras podem aparecer na leitura do pedido.
test("RequestStatus: the seven strings the clients parse today", () => {
  expect(requestStatusSchema.options).toEqual(["queued", "running", "waiting", "completed", "failed", "cancelled", "interrupted"]);
  for (const gone of ["preparing", "starting", "rolled_back", "awaiting_transcription", "succeeded", "todo"]) {
    expect(requestStatusSchema.safeParse(gone).success).toBe(false);
  }
});

test("RequestKind: chat, request, the scheduled execution and the two saved-content requests", () => {
  expect(requestKindSchema.options).toEqual(["chat", "request", "cron_run", "save_content", "save_content_with_transcription"]);
  for (const gone of ["deploy", "cron", "search_request", "voice", "build_request", "step"]) {
    expect(requestKindSchema.safeParse(gone).success).toBe(false);
  }
});

test("the schemas and the exported types name the same values", () => {
  const statuses: readonly RequestStatus[] = requestStatusSchema.options;
  const kinds: readonly RequestKind[] = requestKindSchema.options;
  expect([statuses.length, kinds.length]).toEqual([7, 5]);
});
