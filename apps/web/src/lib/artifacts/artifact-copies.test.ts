import type { ArtifactDto } from "@repo/contracts";
import { afterEach, expect, test } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { artifactCopy, clearArtifactCopies, dropArtifactCopy, keepArtifactCopy } from "./artifact-copies";

const artifact = (id: string) => ({ id, name: id }) as ArtifactDto;

afterEach(() => {
  setReadOnly(false);
  clearArtifactCopies();
});

test("a cópia é de quem a abriu, e sai quando o artefato muda", () => {
  keepArtifactCopy("u1", artifact("a"));
  expect(artifactCopy("u1", "a")?.name).toBe("a");
  expect(artifactCopy("u2", "a")).toBeNull();
  dropArtifactCopy("a");
  expect(artifactCopy("u1", "a")).toBeNull();
});

test("guarda só os últimos abertos: reabrir conta como uso", () => {
  for (let index = 0; index < 50; index++) keepArtifactCopy("u1", artifact(`a${index}`));
  keepArtifactCopy("u1", artifact("a0"));
  keepArtifactCopy("u1", artifact("novo"));
  expect(artifactCopy("u1", "a0")).not.toBeNull();
  expect(artifactCopy("u1", "a1")).toBeNull();
});

test("o visitante com o link não guarda nem lê cópias", () => {
  keepArtifactCopy("u1", artifact("a"));
  setReadOnly(true);
  expect(artifactCopy("u1", "a")).toBeNull();
  keepArtifactCopy("u1", artifact("b"));
  setReadOnly(false);
  expect(artifactCopy("u1", "b")).toBeNull();
});
