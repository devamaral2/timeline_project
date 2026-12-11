import { expect, test } from "vitest";
import { artifactModelOf } from "./artifact-model";

test("a IA que escreveu um artefato vale para os provedores do pi, o OpenCode Go incluido", () => {
  for (const provider of ["anthropic", "openai", "openrouter", "opencode_go"]) {
    expect(artifactModelOf(provider, " modelo-x ")).toEqual({ provider, model: "modelo-x" });
  }
});

test("um par incompleto ou de provedor desconhecido nao vale nada", () => {
  expect(artifactModelOf("opencode-go", "modelo-x")).toBeUndefined();
  expect(artifactModelOf("opencode_go", "  ")).toBeUndefined();
  expect(artifactModelOf(undefined, "modelo-x")).toBeUndefined();
});
