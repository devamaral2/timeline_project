import type { RequestDto } from "@repo/contracts";
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { AgentStepsSection } from "./AgentStepsSection";

const steps: RequestDto["steps"] = [
  { id: "s1", agent: "entidades", label: "Registrar o almoço", status: "completed" },
  { id: "s2", agent: "refeicoes", label: "Calcular os nutrientes", status: "running" },
  { id: "s3", agent: "whatsapp", label: "Ler as conversas", status: "queued" },
  { id: "s4", agent: "task-create", label: "Criar a tarefa", status: "queued" },
  { id: "s5", agent: "perfil-novo", label: "Fazer algo novo", status: "queued" },
];

test("cada passo diz o rótulo do perfil que o executa; o agente interno e o perfil desconhecido aparecem como vieram", () => {
  render(<AgentStepsSection steps={steps} />);

  const rows = within(screen.getByRole("list", { name: "Passos do pedido" })).getAllByRole("listitem");
  expect(rows.map((item) => within(item).getByText(/^(Entidades|Refeições|WhatsApp|task-create|perfil-novo)$/).textContent)).toEqual([
    "Entidades", "Refeições", "WhatsApp", "task-create", "perfil-novo",
  ]);
});

test("os perfis E-mail e Geral também têm rótulo", () => {
  render(<AgentStepsSection steps={[
    { id: "s1", agent: "email", label: "Ler os e-mails", status: "completed" },
    { id: "s2", agent: "geral", label: "Responder", status: "completed" },
  ]} />);

  expect(screen.getByText("E-mail e treinos")).toBeInTheDocument();
  expect(screen.getByText("Geral")).toBeInTheDocument();
});
