import type { AgentRunStreamItem, AgentRunUpdatesUseCase } from "../../api-core/agent-runs/agent-run-updates.usecase";
import { parseCursor } from "../../api-core/agent-runs/update-cursor";
import type { ApiRouteOperation, ApiStreamFrame, ApiStreamRoute } from "../../http/api-route";

export const streamAgentRunUpdatesOperation = {
  method: "GET",
  path: "/api/agent-runs/:runId/stream",
  status: 200,
  statusWhenEmpty: 204,
  authentication: "gateway-session",
} as const satisfies ApiRouteOperation;

/**
 * `GET /api/agent-runs/:runId/stream`: as atualizacoes da execucao como SSE. Cada frame leva `id` (o `seq`) e `data` (a
 * atualizacao); o navegador reconecta sozinho mandando `Last-Event-ID`, e quem nao usa `EventSource` passa `?after=`. A
 * execucao que acaba fecha o stream depois da ultima atualizacao (`run.finished`); pedir o stream de uma que ja acabou, sem
 * nada depois do cursor, responde 204, que o `EventSource` entende como "nao reconecte".
 */
export function streamAgentRunUpdatesRoute(updates: AgentRunUpdatesUseCase): ApiStreamRoute {
  return {
    ...streamAgentRunUpdatesOperation,
    stream: async ({ params, query, headers, actor }, signal) => {
      // O cabecalho que o navegador manda ao reconectar vale mais que o parametro da primeira conexao.
      const lastId = headers["last-event-id"];
      const items = await updates.open(params.runId as string, parseCursor(lastId ?? query.after), actor, signal);
      if (!items) return undefined;
      return mapFrames(items);
    },
  };
}

async function* mapFrames(items: AsyncIterable<AgentRunStreamItem>): AsyncGenerator<ApiStreamFrame> {
  for await (const item of items) {
    if ("update" in item) yield { id: String(item.update.seq), data: item.update };
    else yield { comment: "keep-alive" };
  }
}
