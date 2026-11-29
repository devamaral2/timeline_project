import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { secondsSnapshot, subscribeToSeconds } from "./clock";

describe("secondsSnapshot sem nenhum assinante", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([
    ["antes", "2001-03-04T15:00:00.000Z"],
    ["depois", "2101-03-04T15:00:00.000Z"],
  ])("le a hora atual, e nao a de quando o modulo carregou (%s dela)", (_, instant) => {
    vi.setSystemTime(new Date(instant));

    expect(secondsSnapshot()).toBe(Date.parse(instant));
  });

  it("nao fica com a hora do ultimo tique depois que o ultimo assinante sai", () => {
    vi.setSystemTime(new Date("2026-11-28T15:00:00.000Z"));
    subscribeToSeconds(() => {})();
    vi.setSystemTime(new Date("2026-11-29T15:00:00.000Z"));

    expect(secondsSnapshot()).toBe(Date.parse("2026-11-29T15:00:00.000Z"));
  });

  it("repete o mesmo valor em leituras seguidas, como o useSyncExternalStore exige", () => {
    vi.setSystemTime(new Date("2026-11-28T15:00:00.000Z"));
    const first = secondsSnapshot();
    vi.advanceTimersByTime(999);

    expect(secondsSnapshot()).toBe(first);
  });
});
