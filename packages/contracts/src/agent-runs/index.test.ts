import { expect, test } from "vitest";
import * as agentRuns from "@repo/contracts/agent-runs";

test("the public entry point exports what the other slices import", () => {
  expect(Object.keys(agentRuns).sort()).toEqual([
    "AGENT_RUN_KINDS",
    "AGENT_RUN_UPDATE_TYPES",
    "COMPACTION_TRIGGERS",
    "COMPACTION_TRIGGER_LABELS",
    "FALLBACK_ROLE",
    "ROLES",
    "agentRoleSchema",
    "agentRunPayloadSchemas",
    "agentRunUpdateDataSchemas",
    "compactionLine",
    "compactionTriggerSchema",
    "externalWriteTraceEntry",
    "formatTokenCount",
    "isAgentRunKind",
    "isAgentRunUpdateType",
    "parseAgentRunPayload",
    "parseAgentRunUpdateData",
    "routedAgentSchema",
    "routingDestinationSchema",
    "typedAgentRunUpdateSchema",
  ]);
});
