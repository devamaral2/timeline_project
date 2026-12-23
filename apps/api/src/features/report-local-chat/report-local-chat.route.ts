import type { LocalChatReportResult } from "@repo/contracts";
import { LOCAL_CHAT_ID_PATTERN, LOCAL_CHAT_LIMITS, localChatReportSchema } from "@repo/contracts/schemas";
import { z } from "zod";
import { InvalidInputError } from "../../api-core/agent/errors/agent.errors";
import type { ApiRoute, ApiRouteOperation } from "../../http/api-route";
import type { ReportLocalChatUseCase } from "./report-local-chat.usecase";
import { LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES } from "@repo/contracts/device-key";

export const reportLocalChatOperation = {
  method: "PUT",
  path: "/api/requests/local/:sessionId",
  status: 200,
  authentication: "gateway-session",
  inputLimits: { text: { answer: LOCAL_CHAT_LIMITS.answerChars } },
  bodyLimit: LOCAL_CHAT_REPORT_BODY_LIMIT_BYTES,
} as const satisfies ApiRouteOperation;

/**
 * `PUT /api/requests/local/:sessionId`: o desktop relata a conversa com o Claude Code local. A primeira vez cria a conversa
 * `local` do `agents.db` (o `taskId` da resposta e o id dela); as seguintes acrescentam turnos (reenviar e seguro). A API nao
 * executa nada nessa rota.
 */
export function reportLocalChatRoute(report: Pick<ReportLocalChatUseCase, "execute">): ApiRoute {
  return {
    ...reportLocalChatOperation,
    handler: ({ params, body, actor }): Promise<LocalChatReportResult> => {
      const sessionId = params.sessionId ?? "";
      if (!LOCAL_CHAT_ID_PATTERN.test(sessionId)) throw new InvalidInputError("sessionId is not a valid session identity");
      const parsed = localChatReportSchema.safeParse(body);
      if (!parsed.success) throw new InvalidInputError(z.prettifyError(parsed.error));
      return report.execute(sessionId, parsed.data, actor);
    },
  };
}
