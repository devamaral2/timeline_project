import type { ArtifactDto } from "@repo/contracts";
import { describe, expect, test } from "vitest";
import { afterBookmark, artifactSwipe } from "./artifact-swipe";

const loose = { id: "a", type: "text" } as ArtifactDto;
const saved = { id: "b", type: "text", bookmarkedAt: "2026-12-10T10:00:00.000Z" } as ArtifactDto;

describe("o gesto da linha", () => {
  test("para a direita guarda o que esta solto, e nao ha segunda parada nem acao para a esquerda", () => {
    expect(artifactSwipe(loose, "type")).toEqual({
      toRight: { kind: "save", label: "Salvar", bookmarked: true, returns: true },
      toLeft: null,
      toRightSecond: null,
    });
  });

  test("o mesmo gesto tira o que ja esta salvo; em Salvos a linha sai, no painel do tipo ela volta ao lugar", () => {
    expect(artifactSwipe(saved, "saved").toRight).toEqual({ kind: "unsave", label: "Tirar de Salvos", bookmarked: false });
    expect(artifactSwipe(saved, "type").toRight).toEqual({ kind: "unsave", label: "Tirar de Salvos", bookmarked: false, returns: true });
  });

  test("nenhuma acao apaga", () => {
    const kinds = [artifactSwipe(loose, "type"), artifactSwipe(saved, "saved")].flatMap((swipe) => [swipe.toRight.kind, swipe.toLeft, swipe.toRightSecond]);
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
