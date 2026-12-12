import type { LocalChatReport, LocalChatReportResult } from "@repo/contracts";
import { redactLocalChatReport } from "../../api-core/local-chat/local-chat-redaction";
import type { LocalChats } from "../../api-core/local-chat/local-chats";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";

/**
 * O relato do chat local (ADR 0032): o desktop manda os turnos da conversa com o Claude Code da maquina, e a API cria a
 * conversa `local` (e uma execucao por turno) no `agents.db` na primeira vez e a atualiza nas seguintes. Quem chama e o usuario da sessao do app (sem
 * chave de dispositivo); a conversa nasce no nome dele. O texto e o rastro so entram sem os segredos conhecidos.
 */
export class ReportLocalChatUseCase {
  constructor(private readonly chats: Pick<LocalChats, "report">) {}

  execute(sessionId: string, report: LocalChatReport, actor: AuthenticatedUser): Promise<LocalChatReportResult> {
    return this.chats.report({ userId: actor.userId, sessionId, report: redactLocalChatReport(report) });
  }
}
