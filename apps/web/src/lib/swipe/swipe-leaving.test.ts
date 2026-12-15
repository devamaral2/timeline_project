import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { placeLeaving, showLeaving, useRowRetries, useSwipeLeaving } from "./swipe-leaving";

type Row = { id: string; status: string };
const before: Row = { id: "a", status: "todo" };
const rows: Row[] = [{ id: "a", status: "done" }, { id: "b", status: "todo" }];

describe("placeLeaving", () => {
  it("a linha de saída entra como era antes do gesto; as outras, como estão", () => {
    expect(placeLeaving(rows, { a: { before, shown: true } })).toEqual([before, { id: "b", status: "todo" }]);
    expect(placeLeaving(rows, {})).toEqual(rows);
  });

  it("o item de saída que já não está na lista não volta", () => {
    expect(placeLeaving([{ id: "b", status: "todo" }], { a: { before, shown: false } })).toEqual([{ id: "b", status: "todo" }]);
  });
});

describe("showLeaving", () => {
  it("até a linha mostrar o estado novo vale o item de antes, mesmo com a lista já atualizada; depois, o item como está", () => {
    expect(showLeaving(rows, { a: { before, shown: false } })).toEqual([before, { id: "b", status: "todo" }]);
    expect(showLeaving(rows, { a: { before, shown: true } })).toEqual(rows);
    expect(showLeaving(rows, {})).toEqual(rows);
  });
});

describe("useSwipeLeaving", () => {
  it("guarda o item ao soltar, marca quando a linha mostra o estado novo e o larga quando a animação termina", () => {
    const { result } = renderHook(() => useSwipeLeaving<Row>());

    act(() => result.current.hold(before));
    act(() => result.current.hold({ id: "b", status: "reserved" }));
    expect(result.current.leaving).toEqual({ a: { before, shown: false }, b: { before: { id: "b", status: "reserved" }, shown: false } });

    act(() => result.current.reveal("a"));
    expect(result.current.leaving.a).toEqual({ before, shown: true });
    expect(result.current.leaving.b.shown).toBe(false);

    act(() => result.current.drop("a"));
    expect(Object.keys(result.current.leaving)).toEqual(["b"]);
  });

  it("largar ou revelar quem não está de saída não troca o mapa", () => {
    const { result } = renderHook(() => useSwipeLeaving<Row>());
    const empty = result.current.leaving;

    act(() => result.current.drop("nada"));
    act(() => result.current.reveal("nada"));

    expect(result.current.leaving).toBe(empty);
  });
});

describe("useRowRetries", () => {
  it("so a chave da linha cujo gesto falhou muda: as outras seguem a animacao delas", () => {
    const { result } = renderHook(() => useRowRetries());
    expect(result.current.keyOf("a")).toBe("a:0");
    act(() => result.current.retry("a"));
    expect(result.current.keyOf("a")).toBe("a:1");
    expect(result.current.keyOf("b")).toBe("b:0");
  });
});
