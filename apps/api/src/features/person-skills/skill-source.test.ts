import { describe, expect, it } from "vitest";
import { parseSkillSource, repositoryPath } from "./skill-source";

describe("o endereco de onde instalar", () => {
  it.each([
    ["mattpocock/skills", { repository: "mattpocock/skills", path: "" }],
    [" https://github.com/mattpocock/skills/ ", { repository: "mattpocock/skills", path: "" }],
    ["github.com/vercel-labs/agent-desktop.git", { repository: "vercel-labs/agent-desktop", path: "" }],
    ["https://github.com/a/b/tree/main/skills/pdf?tab=readme#x", { repository: "a/b", ref: "main", path: "skills/pdf" }],
    ["https://github.com/a/b/blob/v1.0/skills/pdf/SKILL.md", { repository: "a/b", ref: "v1.0", path: "skills/pdf" }],
    ["https://github.com/a/b/blob/main/SKILL.md", { repository: "a/b", ref: "main", path: "" }],
    ["npx skills add vercel-labs/agent-skills --skill x", { repository: "vercel-labs/agent-skills", path: "" }],
    ["npx skills@latest add https://github.com/a/b", { repository: "a/b", path: "" }],
  ])("le %s", (text, expected) => {
    expect(parseSkillSource(text)).toEqual(expected);
  });

  it.each([
    "", "skills", "a/b/c", "https://gitlab.com/a/b", "https://github.com.evil.com/a/b", "http://127.0.0.1/a/b", "git@github.com:a/b.git", "../a", "a/..",
    "https://github.com/a/b/issues/1", "https://github.com/a/b/blob/main/README.md", "https://github.com/a/b/tree/main/%2e%2e/x", "https://github.com/a/b/tree/main/%zz",
    "https://user@evil.com/a/b", "npm install a/b",
  ])("recusa %j", (text) => {
    expect(() => parseSkillSource(text)).toThrow(expect.objectContaining({ code: "skill_source_invalid" }));
  });

  it("a pasta pedida nao anda para fora do repositorio", () => {
    expect(repositoryPath("skills/pdf/")).toBe("skills/pdf");
    for (const path of ["../x", "a/../../b", "a\\b", "a/\0"]) expect(() => repositoryPath(path), path).toThrow();
  });
});
