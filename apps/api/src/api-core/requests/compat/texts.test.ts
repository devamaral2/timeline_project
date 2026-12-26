import { agentRunUpdateDataSchemas } from "@repo/contracts/agent-runs";
import { describe, expect, it } from "vitest";
import { ROUTING_SOURCE_LABELS } from "./texts";

describe("ROUTING_SOURCE_LABELS", () => {
  // O web e o Android mostram o texto que a API manda no campo "Origem" do rastro.
  it("tem um nome para toda origem que o contrato aceita", () => {
    for (const source of agentRunUpdateDataSchemas["routing.decision"].shape.source.options) {
      expect(ROUTING_SOURCE_LABELS[source], source).toBeTruthy();
    }
  });

  it("a roteadora de hoje sai com o mesmo nome das anteriores, sem fornecedor nem modelo", () => {
    expect(ROUTING_SOURCE_LABELS.router).toBe("a roteadora decidiu");
    expect(ROUTING_SOURCE_LABELS.bonsai).toBe("a roteadora decidiu");
    expect(ROUTING_SOURCE_LABELS.jev).toBe("a roteadora decidiu");
  });
});
