import { describe, expect, it } from "vitest";
import { GithubSkillRepository } from "./github-skill-repository";

const COMMIT = "c".repeat(40);
type Answer = Response | ((url: URL) => Response);

/** Responde na ordem e guarda o que foi pedido. */
function github(...answers: Answer[]) {
  const asked: { url: string; headers: Record<string, string>; redirect?: string }[] = [];
  const repository = new GithubSkillRepository((async (input: URL, init: RequestInit) => {
    asked.push({ url: String(input), headers: init.headers as Record<string, string>, redirect: init.redirect });
    const answer = answers.shift();
    if (!answer) throw new Error("no more answers");
    return typeof answer === "function" ? answer(input) : answer;
  }) as unknown as typeof fetch);
  return { repository, asked };
}
const json = (value: unknown) => new Response(JSON.stringify(value));
const code = (expected: string) => expect.objectContaining({ code: expected });

describe("o GitHub", () => {
  it("resolve o commit sem dizer nada da pessoa", async () => {
    const { repository, asked } = github(new Response(COMMIT));

    expect(await repository.commit("a/b", undefined)).toBe(COMMIT);
    expect(asked).toEqual([{ url: "https://api.github.com/repos/a/b/commits/HEAD", headers: { accept: "application/vnd.github.sha", "user-agent": "timeline-api" }, redirect: "manual" }]);
  });

  it("le a arvore de uma pasta com os caminhos desde a raiz, sem links nem submodulos", async () => {
    const entry = (path: string, mode: string, type = "blob") => ({ path, mode, type, sha: `sha-${path}`, size: 3 });
    const { repository, asked } = github(json({ sha: "sha-da-pasta", truncated: false, tree: [entry("SKILL.md", "100644"), entry("scripts", "040000", "tree"), entry("scripts/x.sh", "100755"), entry("fora", "120000"), entry("sub", "160000", "commit")] }));

    const tree = await repository.tree("a/b", COMMIT, "skills/pdf");

    expect(asked[0]?.url).toBe(`https://api.github.com/repos/a/b/git/trees/${COMMIT}%3Askills%2Fpdf?recursive=1`);
    expect(tree.files.map((file) => file.path)).toEqual(["skills/pdf/SKILL.md", "skills/pdf/scripts/x.sh"]);
    expect([...tree.folders]).toEqual([["skills/pdf", "sha-da-pasta"], ["skills/pdf/scripts", "sha-scripts"]]);
  });

  it("a arvore cortada pelo GitHub e recusada: faltaria skill sem ninguem saber", async () => {
    const { repository } = github(json({ sha: "s", truncated: true, tree: [] }));
    await expect(repository.tree("a/b", COMMIT, "")).rejects.toThrow(code("skill_repository_too_large"));
  });

  it("o arquivo que nao e texto, ou passa do limite ainda que a arvore dissesse que nao, vem vazio", async () => {
    const { repository, asked } = github(new Response("olá"), new Response(new Uint8Array([0x89, 0x50, 0, 1])), new Response(new Uint8Array([0xff, 0xfe, 0x41])), new Response("x".repeat(100 * 1024 + 1)));

    expect(await repository.text("a/b", COMMIT, "skills/com espaço/SKILL.md")).toBe("olá");
    expect(asked[0]?.url).toBe(`https://raw.githubusercontent.com/a/b/${COMMIT}/skills/com%20espa%C3%A7o/SKILL.md`);
    for (let index = 0; index < 3; index++) expect(await repository.text("a/b", COMMIT, "x")).toBeUndefined();
  });

  it.each([[404, "skill_source_not_found"], [422, "skill_source_not_found"], [403, "skill_github_busy"], [429, "skill_github_busy"], [500, "skill_github_unavailable"]])("o %i vira %s", async (status, expected) => {
    const { repository } = github(new Response("", { status }));
    await expect(repository.commit("a/b", "main")).rejects.toThrow(code(expected));
  });

  it("segue o repositorio que mudou de nome, mas nunca para fora do GitHub", async () => {
    const to = (location: string) => new Response(null, { status: 301, headers: { location } });
    const moved = github(to("https://api.github.com/repositories/1/commits/HEAD"), new Response(COMMIT));
    expect(await moved.repository.commit("a/b", undefined)).toBe(COMMIT);

    for (const location of ["https://evil.com/x", "http://api.github.com/x", "http://169.254.169.254/latest", "https://api.github.com@evil.com/x"]) {
      const { repository, asked } = github(to(location), new Response(COMMIT));
      await expect(repository.commit("a/b", undefined), location).rejects.toThrow(code("skill_github_unavailable"));
      expect(asked, location).toHaveLength(1);
    }
  });

  it("a rede que falha vira a recusa que a tela sabe dizer", async () => {
    await expect(github().repository.commit("a/b", undefined)).rejects.toThrow(code("skill_github_unavailable"));
  });
});
