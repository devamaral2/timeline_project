import type { ExternalWriteRequestDto } from "@repo/contracts";
import { externalWriteRequestListSchema, externalWriteRequestSchema } from "@repo/contracts/schemas";
import type { FakeArea, FakeRequest, FakeResult, FakeStore } from ".";

/**
 * Área dos pedidos de aprovação (ADR 0095): listar por execução, conversa ou só os que esperam, e decidir, com as regras da API (repetir a mesma
 * decisão não muda nada; a contrária é conflito). O aprovado fica `approved`; quem o executa é o worker, que o teste faz
 * trocando a linha na coleção.
 */

export const EXTERNAL_WRITES = "externalWrites";

export function externalWriteFixture(overrides: Partial<ExternalWriteRequestDto> & { id: string }): ExternalWriteRequestDto {
  return externalWriteRequestSchema.parse({
    runId: "run-1",
    threadId: "thread-1",
    service: "github",
    status: "pending",
    readOutside: false,
    createdAt: "2026-12-20T10:00:00.000Z",
    action: "Fazer o merge de um pull request em ana/app (#7)",
    fields: [{ label: "Número do pull request", value: "7" }],
    ...overrides,
  });
}

const table = (store: FakeStore) => store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES);

function decide(status: "approved" | "rejected") {
  return ({ params }: FakeRequest, store: FakeStore): FakeResult => {
    const request = table(store).get(params.requestId ?? "");
    if (!request) return { status: 404 };
    if (request.status !== "pending" && request.status !== status) return { status: 409 };
    const next = { ...request, status };
    table(store).set(next.id, next);
    return { status: 200, body: next };
  };
}

export function externalWritesArea(): FakeArea {
  return {
    name: "external-writes",
    routes: [
      {
        method: "GET",
        path: "/api/external-writes",
        output: externalWriteRequestListSchema,
        handle: ({ query }, store) => ({
          status: 200,
          body: {
            requests: [...table(store).values()].filter((request) =>
              query.has("runId") ? request.runId === query.get("runId")
              : query.has("threadId") ? request.threadId === query.get("threadId")
              : query.get("pending") === "true" && request.status === "pending"),
          },
        }),
      },
      { method: "POST", path: "/api/external-writes/:requestId/approval", output: externalWriteRequestSchema, handle: decide("approved") },
      { method: "POST", path: "/api/external-writes/:requestId/rejection", output: externalWriteRequestSchema, handle: decide("rejected") },
    ],
  };
}
