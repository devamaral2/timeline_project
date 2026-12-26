import { describe, expect, it } from "vitest";
import { decideWrite, type ExternalWrite, NO_PERMISSIONS, type WritePermissions } from "./rule";

/** As permissoes de mentira: so o que a lista diz, como `servico operacao destino`. */
const granted = (...grants: string[]): WritePermissions => ({
  allows: async (service, operation, target) => (grants.includes(`${service} ${operation} ${target}`) ? "permission" : false),
});

const commit: ExternalWrite = {
  service: "github",
  operation: "commit.agent_branch",
  level: "free",
  destination: { target: "ana/app", branch: "agente/x" },
  allowable: true,
};

describe("a regra das escritas externas", () => {
  it.each<[string, ExternalWrite, WritePermissions, string]>([
    ["sem permissao gravada, ate a operacao de padrao livre pergunta", commit, NO_PERMISSIONS, "ask"],
    ["com a permissao da operacao naquele destino, e livre", commit, granted("github commit.agent_branch ana/app"), "free"],
    ["a permissao de outro repositorio nao vale", commit, granted("github commit.agent_branch ana/outro"), "ask"],
    ["a permissao de outra operacao nao vale", commit, granted("github branch.create ana/app"), "ask"],
    ["a permissao de outro servico nao vale", commit, granted("gitlab commit.agent_branch ana/app"), "ask"],
    ["o que e 'perguntar' por padrao tambem pode ser liberado", { ...commit, operation: "pull_request.merge", level: "ask" }, granted("github pull_request.merge ana/app"), "free"],
    ["sem destino determinado pergunta, com qualquer permissao", { ...commit, destination: undefined }, { allows: async () => "permission" }, "ask"],
    ["o que nao pode ser liberado pergunta, com qualquer permissao", { ...commit, allowable: false }, { allows: async () => "permission" }, "ask"],
    ["o 'nunca' nao e liberado por permissao nenhuma", { ...commit, level: "never" }, { allows: async () => "permission" }, "never"],
  ])("%s", async (_name, write, permissions, verdict) => {
    expect((await decideWrite(write, permissions)).verdict).toBe(verdict);
  });

  it.each(["rule", "permission"] as const)("o que e livre leva quem liberou: %s", async (authorization) => {
    expect(await decideWrite(commit, { allows: async () => authorization })).toEqual({ verdict: "free", authorizedBy: authorization });
  });
});
