import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

/** O cartão do chat para a tarefa agendada que a resposta criou (ADR 0081). */

const api = vi.hoisted(() => ({ activate: vi.fn() }));
vi.mock("@/lib/api/scheduled-tasks", async (original) => ({
  ...(await original<typeof import("@/lib/api/scheduled-tasks")>()),
  activateScheduledTask: api.activate,
}));

const { ScheduledTaskCards } = await import("./scheduled-task-cards");

const task = { id: "t 1", name: "Resumo dos e-mails", awaitingActivation: true };

beforeEach(() => {
  api.activate.mockReset().mockResolvedValue(undefined);
});

test("diz que aguarda a ativação, leva à thread e ativa no próprio cartão", async () => {
  render(<ScheduledTaskCards tasks={[task]} userId="user-1" />);

  expect(screen.getByText("Aguardando sua ativação")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Resumo dos e-mails/ })).toHaveAttribute("href", "/user-1/execucoes/threads/t%201");
  fireEvent.click(screen.getByRole("button", { name: "Ativar" }));

  await waitFor(() => expect(screen.getByText("Tarefa agendada ativada")).toBeInTheDocument());
  expect(api.activate).toHaveBeenCalledWith("t 1");
  expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
});

test("a falha fica escrita no cartão, que segue aguardando", async () => {
  api.activate.mockRejectedValue(new Error("caiu"));
  render(<ScheduledTaskCards tasks={[task]} userId="user-1" />);

  fireEvent.click(screen.getByRole("button", { name: "Ativar" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível ativar");
  expect(screen.getByRole("button", { name: "Ativar" })).toBeEnabled();
});

test("a que já está ativa só diz que foi criada, sem botão; sem tarefa, não há cartão", () => {
  const { container, rerender } = render(<ScheduledTaskCards tasks={[{ ...task, awaitingActivation: false }]} userId="user-1" />);

  expect(screen.getByText("Tarefa agendada criada")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
  rerender(<ScheduledTaskCards tasks={[]} userId="user-1" />);
  expect(container).toBeEmptyDOMElement();
});
