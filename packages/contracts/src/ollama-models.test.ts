import { describe, expect, it } from "vitest";
import { MACHINE_MODEL_ID_PATTERN, recommendedRamGb } from "./machines";
import { machineModelUrl, ollamaModelId, ollamaModelName, ollamaModelRef, ollamaPublisher } from "./ollama-models";
import { machineModelSpecSchema } from "./schemas";

describe("um modelo do Ollama", () => {
  it("tem um id que se desfaz no nome e na versao, com e sem dono", () => {
    for (const [ref, id] of [
      [{ name: "qwen3", tag: "8b" }, "ollama~qwen3~8b"],
      [{ name: "MFDoom/deepseek-r1", tag: "8b-q4_K_M" }, "ollama~mfdoom~deepseek-r1~8b-q4_k_m"],
    ] as const) {
      expect(ollamaModelId(ref)).toBe(id);
      expect(id).toMatch(MACHINE_MODEL_ID_PATTERN);
      expect(ollamaModelRef(id)).toEqual({ name: ref.name.toLowerCase(), tag: ref.tag.toLowerCase() });
    }
  });

  it("dois modelos que so diferem em onde o nome acaba tem ids diferentes", () => {
    expect(ollamaModelId({ name: "a-b", tag: "c" })).not.toBe(ollamaModelId({ name: "a", tag: "b-c" }));
    expect(ollamaModelId({ name: "a/b", tag: "c" })).not.toBe(ollamaModelId({ name: "a-b", tag: "c" }));
  });

  it("um id que nao e do Ollama, ou com um pedaco de caminho, nao vira nome", () => {
    for (const id of ["bonsai-2-9b", "ollama", "ollama~", "ollama~so", "ollama~a~b~c~d", "ollama~..~8b", "ollama~a~..", "ollama~a~../x", "ollama~a b~1"]) {
      expect(ollamaModelRef(id), id).toBeNull();
    }
  });

  it("aparece com um nome curto e quem o publicou", () => {
    expect(ollamaModelName({ name: "qwen3", tag: "8b" })).toBe("qwen3 8b");
    expect(ollamaModelName({ name: "dono/modelo", tag: "latest" })).toBe("modelo");
    expect(ollamaModelName({ name: "x".repeat(60), tag: "8b" })).toHaveLength(40);
    expect([ollamaPublisher("qwen3"), ollamaPublisher("dono/modelo")]).toEqual(["Ollama", "dono"]);
  });

  it("o endereco do arquivo e sempre no registro do Ollama, pelo sha256", () => {
    const spec = (name: string) => ({ id: "ollama~x~1b", name: "x", company: "Ollama", companyId: "ollama", bytes: 1, sha256: "a".repeat(64), source: { kind: "ollama" as const, name, tag: "1b" } });
    expect(machineModelUrl(spec("qwen3"))).toBe(`https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:${"a".repeat(64)}`);
    expect(machineModelUrl(spec("dono/modelo"))).toBe(`https://registry.ollama.ai/v2/dono/modelo/blobs/sha256:${"a".repeat(64)}`);
    for (const name of ["../x", "a/../b", "a/b/c", "https://x", "a?b", ""]) expect(machineModelSpecSchema.safeParse(spec(name)).success, name).toBe(false);
  });

  it("a memoria recomendada cresce com o arquivo e nunca encolhe", () => {
    const gb = (size: number) => recommendedRamGb(size * 1e9);
    expect([0.3, 2.5, 5, 9, 14.3, 18.6, 40, 81].map(gb)).toEqual([8, 12, 16, 16, 24, 32, 48, 96]);
    expect(gb(1100)).toBeGreaterThan(1024);
  });
});
