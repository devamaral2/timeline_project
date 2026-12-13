import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsCancelPollMs, agentsDatabasePath, agentsLeaseMs } from "./env";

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

describe("agentsLeaseMs", () => {
  it("sem valor, e o lease padrao do store", () => {
    expect(agentsLeaseMs({})).toBe(60_000);
    expect(agentsLeaseMs({ WORKER_AGENTS_LEASE_MS: "" })).toBe(60_000);
  });

  it("le WORKER_AGENTS_LEASE_MS, o mesmo valor do worker", () => {
    expect(agentsLeaseMs({ WORKER_AGENTS_LEASE_MS: "9000" })).toBe(9000);
  });

  it("recusa um valor que nao e inteiro positivo", () => {
    expect(() => agentsLeaseMs({ WORKER_AGENTS_LEASE_MS: "0" })).toThrow(/WORKER_AGENTS_LEASE_MS/);
    expect(() => agentsLeaseMs({ WORKER_AGENTS_LEASE_MS: "abc" })).toThrow(/WORKER_AGENTS_LEASE_MS/);
  });
});

describe("agentsCancelPollMs", () => {
  it("sem valor, consulta o cancelamento a cada 2 s, qualquer que seja o lease", () => {
    expect(agentsCancelPollMs({})).toBe(2000);
    expect(agentsCancelPollMs({ WORKER_AGENTS_CANCEL_POLL_MS: "" })).toBe(2000);
    expect(agentsCancelPollMs({ WORKER_AGENTS_LEASE_MS: "9000" })).toBe(2000);
  });

  it("le WORKER_AGENTS_CANCEL_POLL_MS, o mesmo valor do worker", () => {
    expect(agentsCancelPollMs({ WORKER_AGENTS_CANCEL_POLL_MS: "500" })).toBe(500);
  });

  it("recusa um valor que nao e inteiro positivo", () => {
    expect(() => agentsCancelPollMs({ WORKER_AGENTS_CANCEL_POLL_MS: "0" })).toThrow(/WORKER_AGENTS_CANCEL_POLL_MS/);
    expect(() => agentsCancelPollMs({ WORKER_AGENTS_CANCEL_POLL_MS: "1.5" })).toThrow(/WORKER_AGENTS_CANCEL_POLL_MS/);
  });
});
