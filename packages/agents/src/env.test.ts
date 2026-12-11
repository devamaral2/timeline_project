import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDatabasePath } from "./env";

const root = resolve(__dirname, "../../..");

describe("agentsDatabasePath", () => {
  it("sem valor, usa .data/agents.sqlite na raiz do monorepo", () => {
    expect(agentsDatabasePath({})).toBe(resolve(root, ".data/agents.sqlite"));
    expect(agentsDatabasePath({ AGENTS_DATABASE_PATH: "" })).toBe(resolve(root, ".data/agents.sqlite"));
  });

  it("aceita um caminho absoluto e resolve o relativo a partir da raiz", () => {
    expect(agentsDatabasePath({ AGENTS_DATABASE_PATH: "/data/agents.sqlite" })).toBe("/data/agents.sqlite");
    expect(agentsDatabasePath({ AGENTS_DATABASE_PATH: "tmp/x.sqlite" })).toBe(resolve(root, "tmp/x.sqlite"));
  });
});
