import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TaskCardDto } from "@repo/contracts";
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
    project: { id: "project-1", name: "diario", personal: true },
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

describe("TaskRow · Linha Pura", () => {
  it("mostra o glifo, o título, o quando, as tags e a duração de uma tarefa de pessoa", () => {
    const card = cardOf({
      status: "todo",
      kind: "common",
      startedAt: "2026-09-14T09:00:00-03:00",
      estimatedFinishAt: "2026-09-14T10:30:00-03:00",
      tags: ["trabalho"],
    });

    render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("button", { name: "A fazer. Mudar status de “Revisar proposta”" })).toBeInTheDocument();
    expect(screen.getByText("Revisar proposta")).toBeInTheDocument();
    expect(screen.getByText("Hoje, 09:00")).toBeInTheDocument();
    expect(screen.getByText("#trabalho")).toBeInTheDocument();
    expect(screen.getByText("1h30")).toBeInTheDocument();
  });

  it("não mostra o código técnico do tipo: o símbolo fica na frente do título e o nome legível vai para o leitor de tela", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "todo", kind: "common" })} userId="user-1" now={NOW} />);

    expect(screen.queryByText("common")).not.toBeInTheDocument();
    expect(screen.getByText("Padrão")).toHaveClass("sr-only");
    const head = container.querySelector("[data-row-head]") as HTMLElement;
    const mark = head.querySelector('[data-kind="common"]') as HTMLElement;
    const title = within(head).getByText("Revisar proposta");
    expect(mark).toHaveAttribute("data-variant", "icon");
    expect(mark).toHaveAttribute("data-actor", "human");
    expect(mark.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("colore só o símbolo do tipo de agente, dentro da cápsula; o de pessoa e as tags ficam neutros", () => {
    const { container, unmount } = render(<TaskRow card={cardOf({ status: "todo", kind: "meal", tags: ["casa"] })} userId="user-1" now={NOW} />);

    const human = container.querySelector('[data-kind="meal"]') as HTMLElement;
    expect(human).toHaveAttribute("data-actor", "human");
    const tags = container.querySelector("[data-row-tags]") as HTMLElement;
    expect(tags.querySelector("[data-actor]")).toBeNull();
    unmount();

    const { container: agentRow } = render(<TaskRow card={cardOf({ actor: "agent", kind: "request", status: "completed" })} userId="user-1" now={NOW} />);
    expect(agentRow.querySelector('[data-kind="request"]')).toHaveAttribute("data-actor", "agent");
  });

  it("põe o quando, a duração, o status do agente e a marca do projeto na ponta direita da Linha 1", () => {
    const project = { id: "p-tp", name: "timeline_project", personal: false };
    const card = cardOf({
      actor: "agent",
      kind: "request",
      status: "completed",
      project,
      startedAt: "2026-09-14T08:00:00-03:00",
      finishedAt: "2026-09-14T09:40:00-03:00",
    });

    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    const aside = container.querySelector("[data-row-head] [data-row-aside]") as HTMLElement;
    expect(within(aside).getByText("há 2 h")).toBeInTheDocument();
    expect(within(aside).getByText("·")).toBeInTheDocument();
    expect(within(aside).getByText("1h40")).toBeInTheDocument();
    expect(within(aside).getByRole("img", { name: "Agente, concluído" })).toBeInTheDocument();
    const mark = within(aside).getByRole("img", { name: "timeline_project" });
    expect(mark).toHaveTextContent("TP");
    expect(screen.queryByText("Concluído")).not.toBeInTheDocument();
  });

  it("não repete a duração de execução enquanto o agente trabalha, porque o quando já é o tempo decorrido", () => {
    const card = cardOf({ actor: "agent", kind: "request", status: "running", startedAt: "2026-09-14T09:48:00-03:00" });
    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    const aside = container.querySelector("[data-row-aside]") as HTMLElement;
    expect(within(aside).getByText("há 12 min")).toBeInTheDocument();
    expect(within(aside).queryByText("12m")).not.toBeInTheDocument();
    expect(aside.textContent).not.toContain("·");
  });

  it("a tarefa de pessoa leva a duração planejada ao lado do quando, na ponta direita", () => {
    const { container } = render(
      <TaskRow
        card={cardOf({ status: "todo", startedAt: "2026-09-14T09:00:00-03:00", estimatedFinishAt: "2026-09-14T10:30:00-03:00" })}
        userId="user-1"
        now={NOW}
      />,
    );

    const aside = container.querySelector("[data-row-aside]") as HTMLElement;
    expect(within(aside).getByText("Hoje, 09:00")).toBeInTheDocument();
    expect(within(aside).getByText("1h30")).toBeInTheDocument();
    expect(screen.getAllByText("1h30")).toHaveLength(1);
  });

  it("sem duração a ponta direita segue só com o quando e a marca do projeto", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "todo", startedAt: undefined, estimatedFinishAt: undefined })} userId="user-1" now={NOW} />);

    const aside = container.querySelector("[data-row-aside]") as HTMLElement;
    expect(within(aside).getAllByText("Sem data")).not.toHaveLength(0);
    expect(within(aside).getByRole("img", { name: "diario" })).toBeInTheDocument();
    expect(aside.textContent).not.toContain("·");
  });

  it("não mostra prioridade nem provedor na Linha 1: eles continuam no detalhe", () => {
    const { container } = render(
      <TaskRow
        card={cardOf({ actor: "agent", kind: "request", status: "completed", model: { provider: "anthropic", model: "um-modelo", effort: "high" }, hermes: true })}
        userId="user-1"
        now={NOW}
      />,
    );

    expect(screen.queryByRole("img", { name: /Prioridade/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Anthropic" })).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Hermes" })).not.toBeInTheDocument();
    expect(container.querySelector("[data-row-aside]")).toBeInTheDocument();
  });

  it("as tags ficam na Linha 2, abaixo do título, e limitadas a uma fileira com +N", () => {
    const { container } = render(
      <TaskRow
        card={cardOf({ status: "todo", tags: ["casa", "leitura", "whatsapp", "viagem", "foco"], startedAt: "2026-09-14T09:00:00-03:00" })}
        userId="user-1"
        now={NOW}
      />,
    );

    const second = container.querySelector("[data-row-second-line]") as HTMLElement;
    expect(within(second).getByText("#casa")).toBeInTheDocument();
    expect(within(second).getByText("#leitura")).toBeInTheDocument();
    expect(within(second).getByText("#whatsapp")).toBeInTheDocument();
    expect(within(second).queryByText("#viagem")).not.toBeInTheDocument();
    expect(within(second).getByText("+2")).toHaveAccessibleName("Mais 2 tags: viagem, foco");
  });

  it("sem tags nem subtarefas a tarefa ocupa só a Linha 1", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "todo", tags: [] })} userId="user-1" now={NOW} />);

    expect(container.querySelector("[data-row-second-line]")).not.toBeInTheDocument();
  });

  it("mostra a tarefa de referência como ponto 'Só agenda', com glifo que é botão e o símbolo neutro", () => {
    const card = cardOf({
      id: "ev-2",
      kind: "meal",
      name: "Almoço no escritório",
      startedAt: "2026-09-14T12:30:00-03:00",
      estimatedFinishAt: "2026-09-14T13:30:00-03:00",
    });

    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("button", { name: "Só agenda. Mudar status de “Almoço no escritório”" })).toBeInTheDocument();
    expect(screen.getByText("Refeição")).toHaveClass("sr-only");
    expect(screen.getByText("Hoje, 12:30")).toBeInTheDocument();
    expect(screen.getByText("1h")).toBeInTheDocument();
    expect(container.querySelector('[data-kind="meal"]')).toHaveAttribute("data-actor", "human");
  });

  it("mostra a tarefa de agente com ponto inerte à esquerda, o tempo decorrido no quando e sem o robô", () => {
    const card = cardOf({
      id: "ev-3",
      actor: "agent",
      kind: "request",
      status: "running",
      name: "Pesquisar voos para novembro",
      startedAt: "2026-09-14T09:48:00-03:00",
    });

    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Pesquisar voos para novembro")).toBeInTheDocument();
    expect(screen.getByText("Pedido")).toHaveClass("sr-only");
    expect(screen.getByText("há 12 min")).toBeInTheDocument();
    expect(container.querySelector('[data-actor="agent"]')).toBeInTheDocument();
    const lead = container.querySelector("[data-row-lead]");
    expect(lead).toBeInTheDocument();
    expect(lead?.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(lead?.querySelector("button, a")).toBeNull();
  });

  it("põe o ícone quadrado do status de agente na ponta, sem o nome por extenso", () => {
    const { container } = render(
      <TaskRow card={cardOf({ actor: "agent", kind: "chat", status: "queued", name: "Treinos da semana", startedAt: "2026-09-14T09:48:00-03:00" })} userId="user-1" now={NOW} />,
    );

    const aside = container.querySelector("[data-row-aside]") as HTMLElement;
    const icon = within(aside).getByRole("img", { name: "Agente, na fila" });
    expect(icon).toHaveAttribute("width", "16");
    expect(icon).toHaveAttribute("height", "16");
    expect(screen.queryByText("Na fila")).not.toBeInTheDocument();
    expect(within(aside).queryByRole("button")).not.toBeInTheDocument();
  });

  it("marca o quando de um a fazer já passado como atrasado", () => {
    const card = cardOf({ status: "todo", startedAt: "2026-09-13T09:00:00-03:00" });

    render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByText("Era ontem").closest("[data-overdue]")).toHaveAttribute("data-overdue", "true");
  });

  it("chama onStatusClick com o cartão ao tocar no glifo de tarefa de pessoa", () => {
    const onStatusClick = vi.fn();
    const card = cardOf({ status: "todo" });

    render(<TaskRow card={card} userId="user-1" now={NOW} onStatusClick={onStatusClick} />);

    fireEvent.click(screen.getByRole("button", { name: /Mudar status de “Revisar proposta”/ }));

    expect(onStatusClick).toHaveBeenCalledWith(card, expect.any(HTMLElement));
  });

  it("leva ao detalhe da tarefa ao tocar no resto da linha", () => {
    render(<TaskRow card={cardOf({ status: "todo" })} userId="user-1" now={NOW} />);

    const link = screen.getByRole("link", { name: /Revisar proposta/ });
    expect(link).toHaveAttribute("href", "/user-1/tarefas/ev-1");
    expect(within(link).getByText("Revisar proposta")).toBeInTheDocument();
  });

  describe("subtarefas na Linha 2", () => {
    it("recebe o controle compacto e a árvore, e liga o fio contínuo", () => {
      const { container } = render(
        <TaskRow
          card={cardOf({ status: "todo", tags: ["casa"] })}
          userId="user-1"
          now={NOW}
          treeOpen
          subtaskControl={<button type="button">1/2 subtarefas</button>}
        >
          <ul aria-label="Subtarefas de “Revisar proposta”">
            <li>Ler a proposta</li>
          </ul>
        </TaskRow>,
      );

      expect(container.querySelector('[data-tree-open="true"]')).toBeInTheDocument();
      const second = container.querySelector("[data-row-second-line]") as HTMLElement;
      expect(within(second).getByRole("button", { name: "1/2 subtarefas" })).toBeInTheDocument();
      expect(within(second).getByText("#casa")).toBeInTheDocument();
      expect(within(second).getByText("·")).toBeInTheDocument();
      expect(within(container).getByRole("list", { name: "Subtarefas de “Revisar proposta”" })).toBeInTheDocument();
    });
  });

  describe("situação da tarefa de agente", () => {
    const finished = (overrides: Partial<TaskCardDto> = {}) =>
      cardOf({
        id: "ag-1", actor: "agent", kind: "request", status: "completed", situation: "to_review", name: "Pesquisar voos",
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

    it("o status do agente fica na Linha 1, e o glifo da esquerda é só a situação", () => {
      const { container } = render(<TaskRow card={finished()} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

      expect(screen.getAllByRole("img", { name: "Agente, concluído" })).toHaveLength(1);
      expect(container.querySelector("[data-row-head]")).toContainElement(screen.getByRole("img", { name: "Agente, concluído" }));
      expect(container.querySelector("[data-row-lead]")).toBeNull();
    });

    it("a tarefa de agente esperando você e a execução agendada têm um ponto inerte, sem botão", () => {
      for (const card of [finished({ status: "waiting", situation: undefined }), finished({ kind: "cron", situation: undefined })]) {
        const { container, unmount } = render(<TaskRow card={card} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

        expect(container.querySelector("[data-row-lead]")).toBeInTheDocument();
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
        unmount();
      }
    });

    it("sem quem trate a situação (a agenda), o lugar fica com o ponto inerte e sem botão", () => {
      const { container } = render(<TaskRow card={finished()} userId="user-1" now={NOW} />);

      expect(container.querySelector("[data-row-lead]")).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });
});
