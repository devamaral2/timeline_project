import { describe, expect, it } from "vitest";
import { isMachineProviderId, machineOfProvider, machineProviderId, MAX_MACHINE_GENERATION_CHUNK } from "./machine-generations";
import { machineGenerationOutputSchema, machineOrderSchema } from "./schemas";

const MACHINE = "00000000-0000-4000-8000-000000000001";

describe("o provedor de um computador", () => {
  it("vai e volta do id do computador", () => {
    expect(machineOfProvider(machineProviderId(MACHINE))).toBe(MACHINE);
    expect(isMachineProviderId(machineProviderId(MACHINE))).toBe(true);
  });

  it.each(["groq", "custom-tadeu-0123456789ab", "machine-", "machine-../x", `x-machine-${MACHINE}`])("%j nao e um computador", (provider) => {
    expect(machineOfProvider(provider)).toBeUndefined();
  });
});

describe("o que passa entre a API e o app", () => {
  it("a ordem de gerar leva so o id e o modelo", () => {
    const order = { id: MACHINE, kind: "generate", modelId: "bonsai-2-9b" };
    expect(machineOrderSchema.parse(order)).toEqual(order);
    expect(machineOrderSchema.safeParse({ ...order, request: { messages: [] } }).success).toBe(false);
  });

  it.each([
    ["o pedaco grande demais", { seq: 0, text: "x".repeat(MAX_MACHINE_GENERATION_CHUNK + 1) }],
    ["o numero negativo", { seq: -1, text: "" }],
    ["o motivo que nao existe", { seq: 0, text: "", failure: "/home/ana" }],
    ["o campo a mais", { seq: 0, text: "", url: "http://x" }],
  ])("recusa %s", (_label, output) => {
    expect(machineGenerationOutputSchema.safeParse(output).success).toBe(false);
  });
});
