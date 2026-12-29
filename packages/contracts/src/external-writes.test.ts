import { expect, test } from "vitest";
import { githubRepositoryFrom } from "./external-writes";

test("githubRepositoryFrom reads what a person types or pastes", () => {
  for (const text of [
    "Ana/Braid", " ana/braid ", "https://github.com/ana/braid", "github.com/ana/braid/", "https://www.github.com/Ana/Braid.git",
    "https://github.com/ana/braid/tree/main/docs", "https://github.com/ana/braid?tab=readme", "git@github.com:ana/braid.git", "ssh://git@github.com/ana/braid.git",
  ]) expect(githubRepositoryFrom(text), text).toBe("ana/braid");
});

test("githubRepositoryFrom refuses what is not a GitHub repository", () => {
  for (const text of [
    "", "braid", "ana/", "ana/braid/tree", "https://gitlab.com/ana/braid", "https://github.com/ana", "https://github.com.evil.com/ana/braid",
    "https://evil.com/github.com/ana/braid", "ana/..", "a b/c", "/home/ana/braid",
  ]) expect(githubRepositoryFrom(text), text).toBeUndefined();
});
