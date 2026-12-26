import type { AgentTraceEntryDto, AgentTraceStatus } from "../agent/agent-trace.dto";
import { externalWriteText } from "../external-writes";
import type { AgentRunUpdateData } from "./updates";

const TRACE_STATUS: Record<AgentRunUpdateData<"external.write">["outcome"], AgentTraceStatus> = {
  held: "pending",
  sent: "pending",
  done: "done",
  failed: "failed",
};

/** A entrada do rastro de uma escrita externa (kind `external_write`), ja com o desfecho mais recente dela. */
export function externalWriteTraceEntry(id: string, startedAt: string, write: AgentRunUpdateData<"external.write">): AgentTraceEntryDto {
  const text = externalWriteText(write);
  return {
    id,
    kind: "external_write",
    label: text.title,
    source: write.tool,
    summary: text.summary,
    status: TRACE_STATUS[write.outcome],
    startedAt,
    fields: [
      { label: "Ação", value: text.action },
      ...(text.destination ? [{ label: "Destino", value: text.destination }] : []),
      { label: "Desfecho", value: text.outcome },
      ...(text.authorization ? [{ label: "Liberação", value: text.authorization }] : []),
    ],
    raw: write,
  };
}
