import type { TaskCardDto } from "@repo/contracts";
import { describe, expect, it } from "vitest";
import type { ExampleTask } from "./agenda-examples";
import { placesOf, putBack } from "./agenda-swipe-restore";

const card = (id: string, status: TaskCardDto["status"]) => ({ id, status, revision: 3 }) as TaskCardDto;
const row = (name: string, taskCard: TaskCardDto) => ({ name, card: taskCard }) as ExampleTask;

describe("a tarefa de volta depois de um gesto que nao gravou", () => {
  it("a que saiu do dia volta ao mesmo lugar, em cada dia em que estava, com o cartao de antes", () => {
    const before = card("t", "todo");
    const byDay = { "2026-09-14": [row("A", card("a", "todo")), row("T", before), row("B", card("b", "todo"))], "2026-09-15": [row("T", before)] };
    const removed = placesOf(byDay, "t");
    expect(removed.map((place) => [place.dayKey, place.index])).toEqual([["2026-09-14", 1], ["2026-09-15", 0]]);

    const without = { "2026-09-14": [byDay["2026-09-14"][0], byDay["2026-09-14"][2]], "2026-09-15": [] } as Record<string, ExampleTask[]>;
    const back = putBack(without, before, removed);
    expect(back["2026-09-14"]?.map((task) => task.name)).toEqual(["A", "T", "B"]);
    expect(back["2026-09-15"]?.map((task) => task.card?.status)).toEqual(["todo"]);
  });

  it("a que ficou no dia perde o status antecipado e volta ao de antes, sem duplicar", () => {
    const before = card("t", "todo");
    const byDay = { "2026-09-14": [row("T", card("t", "done"))] };
    const back = putBack(byDay, before, placesOf({ "2026-09-14": [row("T", before)] }, "t"));
    expect(back["2026-09-14"]?.map((task) => task.card?.status)).toEqual(["todo"]);
  });

  it("uma releitura que ja trouxe uma revisao mais nova fica: o cartao de antes nao a cobre", () => {
    const before = card("t", "todo");
    const newer = { ...card("t", "done"), revision: 4 } as TaskCardDto;
    const back = putBack({ "2026-09-14": [row("T", newer)] }, before, []);
    expect(back["2026-09-14"]?.map((task) => [task.card?.status, task.card?.revision])).toEqual([["done", 4]]);
  });
});
