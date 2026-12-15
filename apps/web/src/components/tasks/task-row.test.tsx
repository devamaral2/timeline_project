import type { TaskCardDto } from "@repo/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { agentCardFixture } from "@/test/agent-card-fixture";
import { projectFixture } from "@/test/project-fixture";
import type { AgentCard } from "@/lib/tasks/agent-card";
import { SWIPE_STOP_PX } from "@/components/threads/SwipeRow";
import { taskSwipe } from "@/lib/tasks/task-swipe";
import { TaskRow } from "./task-row";

const NOW = new Date("2026-09-14T10:00:00-03:00");

function cardOf(overrides: Partial<TaskCardDto>): TaskCardDto {
  return {
    id: "ev-1",
    actor: "human",
    kind: "common",
    priority: "medium",
    name: "Revisar proposta",
    description: "",
    project: projectFixture("project-1", "diario", true),
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...overrides,
  };
}

describe("TaskRow", () => {
  it("desenha o cartão: título e tipo na primeira linha; projeto, quando e tags na segunda; glifo e prioridade na ponta", () => {
    const card = cardOf({
      status: "todo",
      kind: "training",
      startedAt: "2026-09-14T18:30:00-03:00",
      estimatedFinishAt: "2026-09-14T19:30:00-03:00",
      tags: ["saude"],
      priority: "high",
    });

    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    const head = container.querySelector("[data-row-head]") as HTMLElement;
    expect(within(head).getByText("Revisar proposta")).toBeInTheDocument();
    expect(within(head).getByText("Treino")).toBeInTheDocument();
    expect(within(head).getByRole("img", { name: "Treino" })).toBeInTheDocument();
    // O código técnico do tipo não aparece na linha.
    expect(screen.queryByText("training")).not.toBeInTheDocument();
    const meta = container.querySelector("[data-row-meta]") as HTMLElement;
    expect(within(meta).getByText("diario")).toBeInTheDocument();
    expect(meta.querySelector("[data-project-mark]")).toHaveAttribute("data-project-glyph", "wave");
    expect(meta).toHaveTextContent("hoje 18:30");
    expect(within(meta).getByText("#saude")).toBeInTheDocument();
    expect(within(meta).getByRole("img", { name: "Em aberto" })).toBeInTheDocument();
    expect(within(meta).getByRole("img", { name: "Prioridade: Alta" })).toBeInTheDocument();
  });

  it("não há botão de status à esquerda: o status muda pelos gestos e pelo detalhe", () => {
    render(<TaskRow card={cardOf({ status: "todo" })} userId="user-1" now={NOW} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("todas as tags aparecem, sem +N: elas quebram de linha quando não cabem", () => {
    const { container } = render(
      <TaskRow card={cardOf({ status: "todo", tags: ["trabalho", "cliente", "foco", "semana", "extra"] })} userId="user-1" now={NOW} />,
    );

    const meta = container.querySelector("[data-row-meta]") as HTMLElement;
    expect(within(meta).getAllByText(/^#/)).toHaveLength(5);
    expect(meta).not.toHaveTextContent("+");
  });

  it("sem data, a linha não escreve o quando", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "reserved" })} userId="user-1" now={NOW} />);

    expect(container.querySelector("[data-row-meta]")).toHaveTextContent(/^diario/);
    expect(container.querySelector("[data-row-meta]")).not.toHaveTextContent("·");
  });

  it("mostra a tarefa Sem status com o ponto azul", () => {
    const card = cardOf({ id: "ev-2", kind: "meal", name: "Almoço no escritório", startedAt: "2026-09-14T12:30:00-03:00", estimatedFinishAt: "2026-09-14T13:30:00-03:00" });

    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("img", { name: "Sem status" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Refeição" })).toBeInTheDocument();
    expect(container.querySelector("[data-row-meta]")).toHaveTextContent("hoje 12:30");
  });

  it("a linha de agente leva o tipo sem cor nem moldura e o status só como ícone, sem texto por extenso", () => {
    const card = agentCardFixture({ id: "ag-1", kind: "chat", status: "completed", startedAt: "2026-09-14T09:48:00-03:00" });
    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("img", { name: "Conversa" })).toHaveAttribute("data-actor", "agent");
    expect(container.querySelector('[style*="--k-hue"]')).toBeNull();
    expect(screen.getByRole("img", { name: "Agente, concluído" })).toHaveAttribute("viewBox", "0 0 20 20");
    expect(screen.queryByText("Concluído")).not.toBeInTheDocument();
  });

  it("a conversa em andamento não tem botão à esquerda e diz o tempo decorrido", () => {
    const card = agentCardFixture({ id: "ev-3", kind: "chat", status: "running", name: "Pesquisar voos para novembro", startedAt: "2026-09-14T09:48:00-03:00" });
    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("há 12 min")).toBeInTheDocument();
    expect(container.querySelector("[data-actor='agent']")).toBeInTheDocument();
  });

  it("marca de vermelho o relativo de uma tarefa em aberto já passada", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "todo", startedAt: "2026-09-13T09:00:00-03:00" })} userId="user-1" now={NOW} />);

    expect(screen.getByText("atrasada 1 dia")).toHaveAttribute("data-overdue", "true");
    expect(container.querySelector("[data-row-meta]")).toHaveTextContent("atrasada 1 dia 13/09, 09:00");
  });

  it("leva ao detalhe da tarefa ao tocar no resto da linha", () => {
    render(<TaskRow card={cardOf({ status: "todo" })} userId="user-1" now={NOW} />);

    const link = screen.getByRole("link", { name: /Revisar proposta/ });
    expect(link).toHaveAttribute("href", "/user-1/tarefas/ev-1");
    expect(within(link).getByText("Revisar proposta")).toBeInTheDocument();
  });

  it("a tarefa agendada diz o status por extenso e a regra que veio no cartão", () => {
    const card = agentCardFixture({
      id: "agendada",
      kind: "cron",
      status: "preparing",
      schedule: {
        mode: "repeat", date: "2026-09-14", time: "18:30", frequency: "daily", interval: 1,
        weekdays: 0, monthDay: 14, expression: "0 7 * * *", timeZone: "America/Sao_Paulo",
      },
    });

    render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("img", { name: "Aguardando execução" })).toBeInTheDocument();
    expect(screen.getByText("Aguardando execução")).toBeInTheDocument();
    expect(screen.getByText("Todo dia · 18:30")).toBeInTheDocument();
  });

  describe("chat local (rota local, ADR 0032)", () => {
    const local = (overrides: Partial<AgentCard> = {}) =>
      agentCardFixture({ id: "ch-1", kind: "chat", status: "completed", situation: "to_review", name: "Ajustar o desktop", local: true, ...overrides });

    it("a linha diz a rota \"Claude (local)\", de onde veio a conversa", () => {
      render(<TaskRow card={local()} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

      expect(screen.getByText("Claude (local)")).toBeInTheDocument();
    });

    it("a situação do chat local continua mudando pelo glifo da esquerda", () => {
      const onSituationClick = vi.fn();
      render(<TaskRow card={local()} userId="user-1" now={NOW} onSituationClick={onSituationClick} />);

      fireEvent.click(screen.getByRole("button", { name: "Para revisar. Mudar situação de “Ajustar o desktop”" }));
      expect(onSituationClick).toHaveBeenCalledTimes(1);
    });

    it("sem a marca, o chat comum não diz rota nenhuma", () => {
      render(<TaskRow card={local({ local: undefined })} userId="user-1" now={NOW} />);

      expect(screen.queryByText("Claude (local)")).not.toBeInTheDocument();
    });
  });

  describe("situação da conversa", () => {
    const finished = (overrides: Partial<AgentCard> = {}) =>
      agentCardFixture({
        id: "ag-1", kind: "chat", status: "completed", situation: "to_review", name: "Pesquisar voos",
        startedAt: "2026-09-14T09:48:00-03:00", ...overrides,
      });

    it("o glifo da esquerda mostra a situação e o toque pede a escolha à tela, ancorada nele", () => {
      const onSituationClick = vi.fn();
      const card = finished();
      render(<TaskRow card={card} userId="user-1" now={NOW} onSituationClick={onSituationClick} />);

      const glyph = screen.getByRole("button", { name: "Para revisar. Mudar situação de “Pesquisar voos”" });
      expect(glyph).toHaveAttribute("aria-haspopup", "dialog");

      fireEvent.click(glyph);

      expect(onSituationClick).toHaveBeenCalledWith(card, glyph);
    });

    it.each([
      ["to_review", "Para revisar"],
      ["reviewed", "Revisada"],
      ["bookmarked", "Guardada"],
    ] as const)("a situação %s tem o nome acessível %s", (situation, name) => {
      render(<TaskRow card={finished({ situation })} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

      expect(screen.getByRole("button", { name: `${name}. Mudar situação de “Pesquisar voos”` })).toBeInTheDocument();
    });

    it("o status do agente fica na ponta direita da segunda linha, e o glifo da esquerda é só a situação", () => {
      const { container } = render(<TaskRow card={finished()} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

      expect(screen.getAllByRole("img", { name: "Agente, concluído" })).toHaveLength(1);
      expect(container.querySelector("[data-row-meta]")).toContainElement(screen.getByRole("img", { name: "Agente, concluído" }));
    });

    it("sem quem trate a situação, não há botão nenhum à esquerda", () => {
      render(<TaskRow card={finished()} userId="user-1" now={NOW} />);

      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });
  it("o arraste numa subtarefa da gaveta não muda a principal: só o cartão dela desliza", () => {
    const card = cardOf({ status: "todo", startedAt: "2026-09-14T18:30:00-03:00", estimatedFinishAt: "2026-09-14T19:30:00-03:00" });
    const onSwipe = vi.fn();
    const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup", x: number) =>
      fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 10, button: 0 }));
    const drag = (target: Element, dx: number) => {
      pointer(target, "pointerdown", 200);
      pointer(target, "pointermove", 200 + dx / 2);
      pointer(target, "pointermove", 200 + dx);
      pointer(target, "pointerup", 200 + dx);
    };
    // Na primeira parada (a segunda, Cancelar, fica bem depois).
    const far = SWIPE_STOP_PX + 6;

    render(
      <TaskRow card={card} userId="user-1" now={NOW} swipe={taskSwipe(card, "list")} onSwipe={onSwipe}>
        <ul aria-label="Subtarefas"><li><button type="button">Subtarefa</button></li></ul>
      </TaskRow>,
    );
    const row = screen.getByRole("link", { name: /Revisar proposta/ }).closest("li[data-phase]") as HTMLElement;

    drag(screen.getByRole("button", { name: "Subtarefa" }), far);
    drag(screen.getByRole("list", { name: "Subtarefas" }), -far);
    expect(row).toHaveAttribute("data-phase", "idle");
    expect(onSwipe).not.toHaveBeenCalled();
    // A gaveta fica fora do corpo que desliza, mas dentro da linha: sai e fecha junto com ela.
    expect(row).toContainElement(screen.getByRole("list", { name: "Subtarefas" }));

    // O cartão da principal continua deslizando.
    drag(screen.getByRole("link", { name: /Revisar proposta/ }).parentElement as HTMLElement, far);
    expect(onSwipe).toHaveBeenCalledWith(card, expect.objectContaining({ status: "done" }));
  });
});
