import type { AgentRunStatus } from "@repo/contracts";
import { expect, test } from "vitest";
import { agentRunStatusName } from "./run-list";
import { runStatusView } from "./run-status";

test("Aguardando resposta tem nome curto, nome longo, tres pontos e o tom ambar", () => {
  expect(runStatusView("awaiting_user")).toEqual({
    name: "Aguardando resposta",
    longName: "Aguardando resposta do usuário",
    icon: "dots",
    tone: "warning",
  });
});

test("os outros cinco status mantem o nome, o ícone e o tom de sempre", () => {
  const view = (status: AgentRunStatus) => {
    const { name, longName, icon, tone } = runStatusView(status);
    return [name, longName, icon, tone];
  };
  expect(view("queued")).toEqual(["Na fila", "Na fila", "dot", "muted"]);
  expect(view("running")).toEqual(["Em andamento", "Em andamento", "pulse", "accent"]);
  expect(view("succeeded")).toEqual(["Concluída", "Concluída", "tick", "success"]);
  expect(view("failed")).toEqual(["Falhou", "Falhou", "alert", "danger"]);
  expect(view("cancelled")).toEqual(["Cancelada", "Cancelada", "cross", "muted"]);
});

test("a fila que espera o transcritor desenha o aro, e o nome continua Na fila", () => {
  expect(runStatusView("queued", "awaiting_transcription")).toMatchObject({ name: "Na fila", icon: "ring" });
  expect(runStatusView("running", "awaiting_transcription").icon).toBe("pulse");
});

test("nem o nome curto nem o longo chamam o status de Esperando (o status das tarefas de agente) nem de Aguardando revisão (a situação)", () => {
  const view = runStatusView("awaiting_user");
  expect(`${view.name} ${view.longName}`).not.toMatch(/Esperando|revisão/);
  expect(agentRunStatusName("awaiting_user")).toBe(view.name);
});
