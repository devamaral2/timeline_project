import type { TaskKind, TaskPriority } from "@repo/contracts";
import type { AgentKind } from "@/lib/tasks/agent-card";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TaskKindMark } from "./task-kind-mark";
import { TaskPriorityMark } from "./task-priority-mark";
import { situationNames, TaskSituationGlyph } from "./task-situation";
import { TaskStatusGlyph } from "./task-status-glyph";

describe("TaskStatusGlyph", () => {
  it.each([
    ["todo", "Em aberto"],
    ["reserved", "Reservada"],
    ["done", "Feito"],
    ["cancel", "Cancelada"],
  ] as const)("nomeia o status de pessoa %s como %s", (status, name) => {
    render(<TaskStatusGlyph actor="human" status={status} />);

    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  });

  it("Em aberto é o círculo com um ponto no centro; Reservada, Feito e Cancelada são desenhos soltos, sem círculo", () => {
    const shapes = (status: "todo" | "reserved" | "done" | "cancel") => {
      const { container } = render(<TaskStatusGlyph actor="human" status={status} />);
      const svg = container.querySelector("svg") as SVGElement;
      return { circles: svg.querySelectorAll("circle").length, paths: svg.querySelectorAll("path").length, stroke: svg.getAttribute("stroke-width") };
    };

    expect(shapes("todo")).toEqual({ circles: 2, paths: 0, stroke: "1.75" });
    expect(shapes("reserved")).toEqual({ circles: 0, paths: 1, stroke: "1.75" });
    expect(shapes("done")).toEqual({ circles: 0, paths: 1, stroke: "2" });
    expect(shapes("cancel")).toEqual({ circles: 0, paths: 2, stroke: "2" });
  });

  it("usa o ponto azul com nome 'Sem status' quando a tarefa de pessoa não tem status", () => {
    render(<TaskStatusGlyph actor="human" status={null} />);

    expect(screen.getByRole("img", { name: "Sem status" })).toBeInTheDocument();
  });

  it.each([
    ["preparing", "Agente, preparando"],
    ["queued", "Agente, na fila"],
    ["running", "Agente, trabalhando"],
    ["waiting", "Agente, esperando"],
    ["completed", "Agente, concluído"],
    ["interrupted", "Agente, interrompido"],
    ["failed", "Agente, falhou"],
    ["cancelled", "Agente, cancelado"],
  ] as const)("nomeia o status de agente %s como %s", (status, name) => {
    render(<TaskStatusGlyph actor="agent" status={status} />);

    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  });

  it("é só o desenho: o elemento com o nome é o próprio svg, sem moldura em volta", () => {
    render(<TaskStatusGlyph actor="human" status="todo" />);

    expect(screen.getByRole("img", { name: "Em aberto" }).tagName.toLowerCase()).toBe("svg");
  });
});

describe("TaskSituationGlyph", () => {
  it.each([
    ["to_review", "Para revisar"],
    ["reviewed", "Revisada"],
    ["bookmarked", "Guardada"],
  ] as const)("nomeia a situação %s como %s", (situation, name) => {
    render(<TaskSituationGlyph situation={situation} />);

    expect(screen.getByRole("img", { name })).toBeInTheDocument();
    expect(situationNames[situation]).toBe(name);
  });

  it("Revisada leva dois vistos e Guardada um marcador; Para revisar é um círculo vazio", () => {
    const { container: review } = render(<TaskSituationGlyph situation="to_review" />);
    const { container: done } = render(<TaskSituationGlyph situation="reviewed" />);
    const { container: marked } = render(<TaskSituationGlyph situation="bookmarked" />);

    expect(review.querySelectorAll("circle")).toHaveLength(1);
    expect(review.querySelector("path")).toBeNull();
    expect(done.querySelectorAll("circle")).toHaveLength(1);
    expect(done.querySelector("path")?.getAttribute("d")?.match(/m/gi)).toHaveLength(2);
    expect(marked.querySelector("circle")).toBeNull();
  });
});

describe("TaskKindMark", () => {
  const humanKinds: TaskKind[] = ["common", "meal", "sleep", "training"];
  const agentKinds: AgentKind[] = ["chat", "cron"];

  it.each([...humanKinds, ...agentKinds])("escreve o código %s em texto ao lado do ícone", (kind) => {
    const { container } = render(<TaskKindMark kind={kind} />);

    expect(screen.getByText(kind)).toBeInTheDocument();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("sem código, o nome do tipo fica só no leitor de tela e o desenho da tarefa de pessoa leva o tipo para a cor", () => {
    const { container } = render(<TaskKindMark kind="meal" showCode={false} />);

    expect(screen.queryByText("meal")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Refeição" })).toBeInTheDocument();
    expect(container.querySelector("[data-neutral]")).toBeNull();
    expect(container.querySelector("[data-kind='meal'][data-actor='human']")).not.toBeNull();
  });

  it("na linha de agente, o desenho é o mesmo da tarefa de pessoa: sem cor e sem moldura", () => {
    const { container } = render(<TaskKindMark kind="chat" showCode={false} />);

    expect(screen.getByRole("img", { name: "Conversa" })).toHaveAttribute("data-actor", "agent");
    expect(container.querySelector("[data-neutral]")).toBeNull();
    expect(container.querySelector("[style*='--k-hue']")).toBeNull();
  });
});

describe("TaskPriorityMark", () => {
  it.each([
    ["urgent", "Urgente", 4],
    ["high", "Alta", 3],
    ["medium", "Média", 2],
    ["low", "Baixa", 1],
  ] as const satisfies ReadonlyArray<readonly [TaskPriority, string, number]>)(
    "nomeia a prioridade %s como %s e acende %i de 4 barras",
    (priority, label, lit) => {
      const { container } = render(<TaskPriorityMark priority={priority} />);

      expect(screen.getByRole("img", { name: `Prioridade: ${label}` })).toBeInTheDocument();
      expect(container.querySelectorAll('[data-lit="true"]')).toHaveLength(lit);
      expect(container.querySelectorAll("[data-bar]")).toHaveLength(4);
    },
  );
});
