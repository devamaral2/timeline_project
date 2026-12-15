import type { ArtifactDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { afterBookmark, artifactSwipe, withBookmark } from "./artifact-swipe";

const loose = { id: "a", type: "text" } as ArtifactDto;
const saved = { id: "b", type: "text", bookmarkedAt: "2026-12-10T10:00:00.000Z" } as ArtifactDto;

describe("o gesto da linha", () => {
  test("para a direita guarda o que esta solto, e nao ha segunda parada nem acao para a esquerda", () => {
    expect(artifactSwipe(loose)).toEqual({
      toRight: { kind: "save", label: "Salvar", bookmarked: true, returns: true },
      toLeft: null,
      toRightSecond: null,
    });
  });

  test("o mesmo gesto tira o que ja esta salvo, e a linha volta ao lugar: a lista e uma so", () => {
    expect(artifactSwipe(saved).toRight).toEqual({ kind: "unsave", label: "Tirar de Salvos", bookmarked: false, returns: true });
  });

  test("nenhuma acao apaga", () => {
    const kinds = [artifactSwipe(loose), artifactSwipe(saved)].flatMap((swipe) => [swipe.toRight.kind, swipe.toLeft, swipe.toRightSecond]);
    expect(kinds.filter((kind) => kind !== null)).toEqual(["save", "unsave"]);
  });
});

describe("o artefato logo depois do gesto", () => {
  const now = new Date("2026-12-15T12:00:00.000Z");

  test("salvar poe o instante, salvar de novo o mantem e tirar o apaga, sem mexer no resto", () => {
    const after = afterBookmark(loose, true, now);
    expect(after.bookmarkedAt).toBe("2026-12-15T12:00:00.000Z");
    expect(afterBookmark(saved, true, now).bookmarkedAt).toBe("2026-12-10T10:00:00.000Z");
    expect("bookmarkedAt" in afterBookmark(saved, false, now)).toBe(false);
    expect(loose).not.toHaveProperty("bookmarkedAt");
  });
});

describe("a marca que o servidor confirmou", () => {
  test("troca so a marca de Salvos e deixa o resto do artefato como a ultima leitura o trouxe", () => {
    const read = { ...loose, name: "Nome novo" } as ArtifactDto;
    expect(withBookmark(read, "2026-12-10T10:00:00.000Z")).toMatchObject({ name: "Nome novo", bookmarkedAt: "2026-12-10T10:00:00.000Z" });
    expect(withBookmark({ ...saved, name: "Outro" } as ArtifactDto, undefined)).toEqual({ id: "b", type: "text", name: "Outro" });
  });
});
