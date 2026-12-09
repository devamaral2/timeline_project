import type { TaskCardDto } from "@repo/contracts";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { projectFixture } from "@/test/project-fixture";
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
  it("desenha a Linha Pura: glifo, ícone do tipo colado no título, quando, duração e projeto", () => {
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
    expect(screen.getByRole("img", { name: "Padrão" })).toBeInTheDocument();
    // O código técnico do tipo não aparece na linha.
    expect(screen.queryByText("common")).not.toBeInTheDocument();
    expect(screen.getByText("Hoje, 09:00")).toBeInTheDocument();
    expect(screen.getByText("· 1h30")).toBeInTheDocument();
    expect(screen.getByText("#trabalho")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "diario" })).toHaveAttribute("data-project-glyph", "wave");
  });

  it("não mostra prioridade nem o nome do projeto: a linha fica silenciosa", () => {
    const { container } = render(
      <TaskRow card={cardOf({ status: "todo", priority: "urgent", project: projectFixture("p-tp", "timeline_project") })} userId="user-1" now={NOW} />,
    );

    expect(screen.queryByRole("img", { name: /^Prioridade:/ })).not.toBeInTheDocument();
    expect(screen.queryByText("timeline_project")).not.toBeInTheDocument();
    expect(within(container.querySelector("[data-row-aside]") as HTMLElement).getByRole("img", { name: "timeline_project" })).toHaveAttribute(
      "data-project-glyph",
      "sun",
    );
  });

  it("a tarefa de agente leva o tipo sem cor nem moldura e o status só como ícone, sem texto por extenso", () => {
    const card = cardOf({ actor: "agent", kind: "review_request", status: "completed", startedAt: "2026-09-14T09:48:00-03:00" });
    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("img", { name: "Revisão" })).toHaveAttribute("data-actor", "agent");
    expect(container.querySelector('[style*="--k-hue"]')).toBeNull();
    expect(screen.getByRole("img", { name: "Agente, concluído" })).toHaveAttribute("viewBox", "0 0 20 20");
    expect(screen.queryByText("Concluído")).not.toBeInTheDocument();
  });

  it("as tags ficam numa única fileira neutra, com +N para o excedente", () => {
    const { container } = render(
      <TaskRow card={cardOf({ status: "todo", tags: ["trabalho", "cliente", "foco", "semana", "extra"] })} userId="user-1" now={NOW} />,
    );

    const tags = container.querySelector("[data-row-tags]") as HTMLElement;
    expect(within(tags).getAllByText(/^#/)).toHaveLength(3);
    expect(within(tags).getByText("+2")).toBeInTheDocument();
    expect(tags).not.toHaveTextContent("#semana");
  });

  it("sem tags não há segunda linha", () => {
    const { container } = render(<TaskRow card={cardOf({ status: "todo", tags: [] })} userId="user-1" now={NOW} />);

    expect(container.querySelector("[data-row-tags]")).not.toBeInTheDocument();
  });

  it("mostra a tarefa de referência como ponto 'Só agenda', com glifo que é botão", () => {
    const card = cardOf({ id: "ev-2", kind: "meal", name: "Almoço no escritório", startedAt: "2026-09-14T12:30:00-03:00", estimatedFinishAt: "2026-09-14T13:30:00-03:00" });

    render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.getByRole("button", { name: "Só agenda. Mudar status de “Almoço no escritório”" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Refeição" })).toBeInTheDocument();
    expect(screen.getByText("Hoje, 12:30")).toBeInTheDocument();
    expect(screen.getByText("· 1h")).toBeInTheDocument();
  });

  it("a tarefa de agente em andamento tem ponto inerte à esquerda e tempo decorrido", () => {
    const card = cardOf({ id: "ev-3", actor: "agent", kind: "request", status: "running", name: "Pesquisar voos para novembro", startedAt: "2026-09-14T09:48:00-03:00" });
    const { container } = render(<TaskRow card={card} userId="user-1" now={NOW} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("há 12 min")).toBeInTheDocument();
    expect(container.querySelector("[data-actor='agent']")).toBeInTheDocument();
    expect(container.querySelector("[data-row-lead] svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("marca o quando de um a fazer já passado como atrasado", () => {
    render(<TaskRow card={cardOf({ status: "todo", startedAt: "2026-09-13T09:00:00-03:00" })} userId="user-1" now={NOW} />);

    expect(screen.getByText("Era ontem")).toHaveAttribute("data-overdue", "true");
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

  it("a tarefa agendada diz o status por extenso e a regra que veio no cartão", () => {
    const card = cardOf({
      actor: "agent",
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
    const local = (overrides: Partial<TaskCardDto> = {}) =>
      cardOf({ id: "ch-1", actor: "agent", kind: "chat", status: "completed", situation: "to_review", name: "Ajustar o desktop", local: true, ...overrides });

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

  describe("rótulo do agente (spec 321)", () => {
    const attended = (overrides: Partial<TaskCardDto> = {}) =>
      cardOf({ id: "ch-2", actor: "agent", kind: "chat", status: "running", name: "Almoço", ...overrides });

    it("a linha da conversa diz o rótulo do perfil que a atende", () => {
      render(<TaskRow card={attended({ agent: "refeicoes" })} userId="user-1" now={NOW} />);

      expect(screen.getByText("Refeições")).toBeInTheDocument();
    });

    it("a conversa do Hermes antigo, sem perfil, segue se lendo como Hermes", () => {
      render(<TaskRow card={attended({ hermes: true })} userId="user-1" now={NOW} />);

      expect(screen.getByText("Hermes")).toBeInTheDocument();
    });

    it("sem perfil nem Hermes, a linha não diz agente nenhum", () => {
      render(<TaskRow card={attended()} userId="user-1" now={NOW} />);

      expect(screen.queryByText("Hermes")).not.toBeInTheDocument();
      expect(screen.queryByText("Geral")).not.toBeInTheDocument();
    });

    it("um perfil desconhecido aparece como veio, sem quebrar a linha", () => {
      render(<TaskRow card={attended({ agent: "agente-novo" as never })} userId="user-1" now={NOW} />);

      expect(screen.getByText("agente-novo")).toBeInTheDocument();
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

    it("o status do agente fica na ponta direita, e o glifo da esquerda é só a situação", () => {
      const { container } = render(<TaskRow card={finished()} userId="user-1" now={NOW} onSituationClick={vi.fn()} />);

      expect(screen.getAllByRole("img", { name: "Agente, concluído" })).toHaveLength(1);
      expect(container.querySelector("[data-row-aside]")).toContainElement(screen.getByRole("img", { name: "Agente, concluído" }));
      expect(container.querySelector("[data-row-lead]")).toBeNull();
    });

    it("sem quem trate a situação (a agenda), o lugar fica com o ponto inerte e sem botão", () => {
      const { container } = render(<TaskRow card={finished()} userId="user-1" now={NOW} />);

      expect(container.querySelector("[data-row-lead]")).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });
});
