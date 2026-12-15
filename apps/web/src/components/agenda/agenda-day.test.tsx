import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setReadOnly } from "@/lib/session/read-only-store";
import { taskFixture } from "@/test/fake-api/tasks";
import { SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { AgendaDay } from "./agenda-day";
import { EXAMPLE_NOW, EXAMPLE_TODAY } from "./agenda-examples";

const props = { dayKey: EXAMPLE_TODAY, now: EXAMPLE_NOW, trackings: {}, missedTasks: {}, onSelectTask: vi.fn() };

afterEach(() => setReadOnly(false));

const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }));
const dragRight = (target: Element, dx: number) => {
  pointer(target, "pointerdown", 100);
  pointer(target, "pointermove", 100 + dx / 2);
  pointer(target, "pointermove", 100 + dx);
  pointer(target, "pointerup", 100 + dx);
};

const cardTask = (status: "todo" | "done" | undefined = "todo") => {
  const card = taskFixture({ id: "ev-status", name: "Estudar", kind: "common", actor: "human", status, startedAt: "2026-09-14T09:00:00-03:00", estimatedFinishAt: "2026-09-14T10:00:00-03:00" });
  return { card, tasks: [{ name: "Estudar", type: "common" as const, time: "09:00 — 10:00", minutes: 60, duration: "1 h", card }] };
};

test("o glifo de status de uma tarefa de pessoa não é botão: é só o desenho (ADR 0047)", () => {
  const { tasks } = cardTask();
  render(<AgendaDay {...props} userId="user-1" tasks={tasks} onSwipe={vi.fn()} />);

  expect(screen.queryByRole("button", { name: /Mudar status/ })).not.toBeInTheDocument();
  expect(screen.getByRole("img", { name: "Em aberto" }).tagName.toLowerCase()).toBe("svg");
});

test("arrastar para a direita e soltar dá Feito e a linha volta ao lugar; o visitante somente leitura não desliza", () => {
  const onSwipe = vi.fn();
  const { card, tasks } = cardTask();
  const { unmount } = render(<AgendaDay {...props} userId="user-1" tasks={tasks} onSwipe={onSwipe} />);

  const slider = screen.getByRole("link", { name: "Estudar" }).closest("article")?.parentElement as HTMLElement;
  dragRight(slider, SWIPE_STOP_PX + 40);
  expect(onSwipe).toHaveBeenCalledWith(card, expect.objectContaining({ kind: "done", status: "done", returns: true }), expect.any(String));
  unmount();

  onSwipe.mockClear();
  setReadOnly(true);
  render(<AgendaDay {...props} userId="user-1" tasks={tasks} onSwipe={onSwipe} />);
  dragRight(screen.getByRole("link", { name: "Estudar" }).closest("article")?.parentElement as HTMLElement, SWIPE_STOP_PX + 40);
  expect(onSwipe).not.toHaveBeenCalled();
});

test("a linha da agenda é o cartão da tarefa: horário à esquerda, tipo na ponta, projeto e duração embaixo", () => {
  const { tasks } = cardTask("done");
  render(<AgendaDay {...props} userId="user-1" tasks={tasks} onSwipe={vi.fn()} />);

  const row = screen.getByRole("link", { name: "Estudar" }).closest("article") as HTMLElement;
  expect(within(row).getByText("09:00")).toBeInTheDocument();
  expect(within(row).getByText("Padrão")).toBeInTheDocument();
  expect(within(row).getByText("1h")).toBeInTheDocument();
  expect(within(row).getByRole("img", { name: "Feito" })).toBeInTheDocument();
});

test("an task in its window shows start and end times, not a running timer", () => {
  render(<AgendaDay {...props} />);

  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  expect(screen.queryByText("Em andamento")).not.toBeInTheDocument();
  const card = screen.getByRole("button", { name: "Revisar proposta" }).closest("article");
  if (!card) throw new Error("Linha da tarefa não encontrada");
  expect(within(card).getByText("09:00")).toBeInTheDocument();
  expect(within(card).getByText("10:30")).toBeInTheDocument();
});

test("task status and the task annotation do not change the card timing", () => {
  render(<AgendaDay {...props}
    trackings={{ "BRD-25": { id: "BRD-25", status: "done", priority: "low" } }}
    missedTasks={{ [`${EXAMPLE_TODAY}:Revisar proposta`]: true }}
  />);

  const card = screen.getByRole("button", { name: "Revisar proposta" }).closest("article");
  if (!card) throw new Error("Linha da tarefa não encontrada");
  expect(within(card).queryByRole("timer")).not.toBeInTheDocument();
  expect(within(card).getByText("Não realizado")).toBeInTheDocument();
  expect(card).toHaveAttribute("data-missed", "true");
  expect(within(card).getByRole("img", { name: "Feito" })).toBeInTheDocument();
  expect(within(card).getByRole("img", { name: "Prioridade: Baixa" })).toBeInTheDocument();
});

test("future and past days neither start timers nor add missed annotations", () => {
  const { rerender } = render(<AgendaDay {...props} dayKey="2026-09-15" />);
  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  expect(screen.queryByText("Não realizado")).not.toBeInTheDocument();
  expect(screen.getByText("45 min")).toBeInTheDocument();
  expect(screen.getAllByRole("article")[0]).toHaveAttribute("data-time-position", "upcoming");

  rerender(<AgendaDay {...props} dayKey="2026-09-12" />);
  expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  expect(screen.queryByText("Não realizado")).not.toBeInTheDocument();
  expect(screen.getAllByRole("article")[0]).toHaveAttribute("data-time-position", "past");
});

test("empty days can be omitted from the continuous list", () => {
  const { rerender } = render(<AgendaDay {...props} tasks={[]} />);
  expect(screen.getByText("Um dia livre, do seu jeito.")).toBeInTheDocument();

  rerender(<AgendaDay {...props} tasks={[]} hideWhenEmpty />);
  expect(screen.queryByRole("region")).not.toBeInTheDocument();
  expect(screen.queryByText("Um dia livre, do seu jeito.")).not.toBeInTheDocument();
});

test("an task is running inside its window, past afterwards and upcoming before", () => {
  render(<AgendaDay {...props} tasks={[
    { name: "Reunião longa", type: "common", time: "09:00 — 11:00", minutes: 120, duration: "2 h", startedAt: "2026-09-14T09:00:00-03:00", finishedAt: "2026-09-14T11:00:00-03:00" },
    { name: "Mais cedo", type: "meal", time: "07:00 — 07:30", minutes: 30, duration: "30 min", startedAt: "2026-09-14T07:00:00-03:00", finishedAt: "2026-09-14T07:30:00-03:00" },
    { name: "Mais tarde", type: "meal", time: "12:00 — 12:30", minutes: 30, duration: "30 min", startedAt: "2026-09-14T12:00:00-03:00", finishedAt: "2026-09-14T12:30:00-03:00" },
  ]} />);

  // O estado aparece só na borda e no ponto do ícone, nunca como texto.
  expect(screen.getByRole("button", { name: "Reunião longa" }).closest("article")).toHaveAttribute("data-time-position", "running");
  expect(screen.getByRole("button", { name: "Mais cedo" }).closest("article")).toHaveAttribute("data-time-position", "past");
  expect(screen.getByRole("button", { name: "Mais tarde" }).closest("article")).toHaveAttribute("data-time-position", "upcoming");
  expect(screen.queryByText("Em andamento")).not.toBeInTheDocument();
});

const slotsOf = () => Array.from(document.querySelectorAll<HTMLElement>("[data-free-time]"));

test("free windows fill the gaps between tasks and until midnight, with their duration highlighted", () => {
  const onPlanFreeWindow = vi.fn();
  render(<AgendaDay {...props} dayKey="2026-09-15" onPlanFreeWindow={onPlanFreeWindow} tasks={[
    { name: "Almoço", type: "meal", time: "13:00 — 14:00", minutes: 60, duration: "1 h", startedAt: "2026-09-15T13:00:00-03:00", finishedAt: "2026-09-15T14:00:00-03:00" },
    { name: "Jantar", type: "meal", time: "20:00 — 21:00", minutes: 60, duration: "1 h", startedAt: "2026-09-15T20:00:00-03:00", finishedAt: "2026-09-15T21:00:00-03:00" },
  ]} />);

  const [between, afterLast] = slotsOf();
  expect(slotsOf()).toHaveLength(2);
  expect(between).toHaveTextContent("14:00");
  expect(between).toHaveTextContent("20:00");
  expect(between).toHaveTextContent("Livre");
  expect(within(between).getByText("6")).toBeInTheDocument();
  expect(within(between).getByText("h")).toBeInTheDocument();
  expect(afterLast).toHaveTextContent("21:00");
  expect(afterLast).toHaveTextContent("24:00");
  expect(afterLast).toHaveTextContent("Livre até o fim do dia");
  expect(within(afterLast).getByText("3")).toBeInTheDocument();
  // Não são tarefas: a linha é um botão que leva a janela ao chat do Hermes.
  expect(screen.getAllByRole("article")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Planejar com o agente a janela livre das 14:00 às 20:00" }));
  expect(onPlanFreeWindow).toHaveBeenCalledWith(expect.objectContaining({ dayKey: "2026-09-15", minutes: 360, endsAtMidnight: false }));
});

test("free windows keep the chronological order and know which one is happening now", () => {
  render(<AgendaDay {...props} now={new Date("2026-09-14T15:00:00-03:00").getTime()} tasks={[
    { name: "Manhã", type: "common", time: "08:00 — 09:00", minutes: 60, duration: "1 h", startedAt: "2026-09-14T08:00:00-03:00", finishedAt: "2026-09-14T09:00:00-03:00" },
    { name: "Noite", type: "common", time: "20:00 — 21:00", minutes: 60, duration: "1 h", startedAt: "2026-09-14T20:00:00-03:00", finishedAt: "2026-09-14T21:00:00-03:00" },
  ]} />);

  const items = screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
  expect(items[0]).toContain("Manhã");
  expect(items[1]).toContain("Livre");
  expect(items[2]).toContain("Noite");
  expect(items[3]).toContain("Livre até o fim do dia");
  expect(slotsOf()[0]).toHaveAttribute("data-time-position", "running");
  expect(slotsOf()[1]).toHaveAttribute("data-time-position", "upcoming");
});

test("a gap shorter than 15 minutes is not a free window, and the switch hides them all", () => {
  const tasks = [
    { name: "Primeiro", type: "common", time: "08:00 — 09:00", minutes: 60, duration: "1 h", startedAt: "2026-09-15T08:00:00-03:00", finishedAt: "2026-09-15T09:00:00-03:00" },
    { name: "Segundo", type: "common", time: "09:10 — 10:00", minutes: 50, duration: "50 min", startedAt: "2026-09-15T09:10:00-03:00", finishedAt: "2026-09-15T10:00:00-03:00" },
  ];
  const { rerender } = render(<AgendaDay {...props} dayKey="2026-09-15" tasks={tasks} />);
  expect(slotsOf()).toHaveLength(1);
  expect(slotsOf()[0]).toHaveTextContent("10:00");
  expect(slotsOf()[0]).toHaveTextContent("24:00");

  rerender(<AgendaDay {...props} dayKey="2026-09-15" tasks={tasks} showFreeTime={false} />);
  expect(slotsOf()).toHaveLength(0);
});

test("an empty day and the task count do not get free windows", () => {
  render(<AgendaDay {...props} tasks={[]} />);
  expect(slotsOf()).toHaveLength(0);
});

test("as tags ficam na segunda linha, depois do projeto e da duração, na mesma linha dos símbolos da direita", () => {
  render(<AgendaDay {...props} />);

  const row = screen.getByRole("button", { name: "Revisar proposta" }).closest("article");
  if (!row) throw new Error("Linha da tarefa não encontrada");

  expect(within(row).getByText("#trabalho")).toBeInTheDocument();
  expect(within(row).getByText("Padrão")).toBeInTheDocument();
  expect(row).toHaveTextContent("1 h 30"); // a duração fica na segunda linha, com o projeto
});

test("todas as tags aparecem na segunda linha e quebram de linha quando não cabem", () => {
  const card = taskFixture({
    id: "ev-tags",
    name: "Estudar",
    kind: "common",
    status: "todo",
    tags: ["estudo", "foco", "casa", "extra"],
    startedAt: "2026-09-14T09:00:00-03:00",
    estimatedFinishAt: "2026-09-14T10:00:00-03:00",
  });
  render(<AgendaDay {...props} userId="user-1" tasks={[
    { name: "Estudar", type: "common", time: "09:00 — 10:00", minutes: 60, duration: "1 h", card },
  ]} />);

  const row = screen.getByRole("link", { name: "Estudar" }).closest("article");
  if (!row) throw new Error("Linha da tarefa não encontrada");

  expect(within(row).getAllByText(/^#/).map((tag) => tag.textContent)).toEqual(["#estudo", "#foco", "#casa", "#extra"]);
  expect(row).not.toHaveTextContent("+");
});
