import { CHOSEN_REPOSITORY_OPERATION } from "@repo/contracts/external-writes";
import { describe, expect, test } from "vitest";
import { GITHUB_OPERATIONS } from "./github-catalog";
import { storedPermissions } from "./stored-permissions";

/** As linhas gravadas de mentira: (pessoa, servico, operacao, destino). */
const stored = (...rows: [string, string, string, string][]) =>
  storedPermissions({
    holds: async (userId, service, operations, target) => rows.some(([u, s, o, t]) => u === userId && s === service && t === target && operations.includes(o)),
  });

const released = async (permissions: ReturnType<typeof storedPermissions>, userId: string, target: string, service = "github") => {
  const found: string[] = [];
  for (const operation of Object.keys(GITHUB_OPERATIONS)) if (await permissions(userId).allows(service, operation, target)) found.push(operation);
  return found.sort();
};

describe("o repositório escolhido (ADR 0095)", () => {
  const chosen = stored(["ana", "github", CHOSEN_REPOSITORY_OPERATION, "ana/app"]);

  test("libera só a linha 'Livre' da spec #569", async () => {
    // Criar branch do agente, fazer commit nela, abrir e atualizar o PR dela, criar e comentar issue e PR.
    expect(await released(chosen, "ana", "ana/app")).toEqual(
      ["branch.create", "commit.agent_branch", "issue.comment", "issue.create", "pull_request.comment", "pull_request.create", "pull_request.update"],
    );
  });

  test("só nele, só de quem escolheu e só no serviço dele", async () => {
    expect(await released(chosen, "ana", "ana/outro")).toEqual([]);
    expect(await released(chosen, "bia", "ana/app")).toEqual([]);
    expect(await released(chosen, "ana", "ana/app", "firecrawl")).toEqual([]);
  });

  test("a permissão de uma operação libera só ela", async () => {
    expect(await released(stored(["ana", "github", "pull_request.merge", "ana/app"]), "ana", "ana/app")).toEqual(["pull_request.merge"]);
  });

  test("diz o que liberou: a regra do repositório escolhido ou a permissão da operação, que vale primeiro", async () => {
    const both = stored(["ana", "github", CHOSEN_REPOSITORY_OPERATION, "ana/app"], ["ana", "github", "issue.create", "ana/app"]);

    expect(await both("ana").allows("github", "issue.comment", "ana/app")).toBe("rule");
    expect(await both("ana").allows("github", "issue.create", "ana/app")).toBe("permission");
    expect(await both("ana").allows("github", "pull_request.merge", "ana/app")).toBe(false);
  });
});
