import { describe, expect, it } from "vitest";
import type { ServerEnv } from "../../config/env";
import { claudeLocalProblem } from "./claude-local-problem";

const choice = { provider: "claude_code", model: "opus", effort: "high" } as const;
const env = { BRAID_CLAUDE_CODE: "on", BRAID_OWNER_ACCESS_KEY: "bak_chave-do-dono" } as ServerEnv;
const lists = { models: async () => [{ id: "opus", name: "Opus", efforts: ["low", "high"] as const, fast: true }] };
const check = claudeLocalProblem(env, lists, async () => "dono");

describe("o Claude (local) num agente", () => {
  it("o dono da maquina usa um modelo que o programa informa", async () => {
    expect(await check("dono", choice)).toBeUndefined();
    expect(await check("dono", { ...choice, model: "outro" })).toEqual({ message: "O modelo outro não está disponível no Claude (local)." });
  });

  it("outra pessoa nao usa", async () => {
    expect(await check("ana", choice)).toEqual({ message: "O Claude (local) não está disponível para você." });
  });

  it("o nivel e as chaves sao os que o programa declara no modelo", async () => {
    expect(await check("dono", { ...choice, fast: true })).toBeUndefined();
    expect(await check("dono", { ...choice, effort: "max" })).toMatchObject({ code: "invalid_input" });
    expect(await check("dono", { ...choice, ultracode: true })).toMatchObject({ code: "invalid_input" });
  });
});
