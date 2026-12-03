import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { TaskArtifactDto } from "@repo/contracts";
import { taskFixture } from "@/test/fake-api/tasks";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }), usePathname: () => "/u1/tarefas/t1" }));
vi.mock("@/components/detail/EntityAiEditBar", () => ({ EntityAiEditBar: () => <div data-testid="ai-bar" /> }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: vi.fn(),
}));

const { TaskDetailView } = await import("./TaskDetailView");

function view(task = taskFixture({ id: "t1", name: "Revisar proposta" })) {
  return render(<TaskDetailView userId="u1" task={task} onChanged={async () => {}} />);
}

function noteLink(id: string, name: string): TaskArtifactDto {
  return {
    relation: "uses",
    fromRecurrence: false,
    artifact: { id, name, type: "text", global: false, tags: [], data: { body: "corpo" } },
  } as unknown as TaskArtifactDto;
}

test("a barra do topo não tem lápis solto: 'Editar' e 'Excluir' ficam no menu 'Mais ações'", () => {
  view();

  const top = screen.getByRole("navigation", { name: "Navegação do registro" });
  expect(within(top).queryByRole("button", { name: /editar/i })).not.toBeInTheDocument();
  expect(within(top).getAllByRole("button")).toHaveLength(1);

  fireEvent.click(within(top).getByRole("button", { name: "Mais ações" }));
  const menu = screen.getByRole("menu");
  expect(within(menu).getByRole("menuitem", { name: "Editar" })).toBeInTheDocument();
  expect(within(menu).getByRole("menuitem", { name: "Excluir" })).toBeInTheDocument();

  fireEvent.click(within(menu).getByRole("menuitem", { name: "Editar" }));
  expect(push).toHaveBeenCalledWith("/u1/tarefas/t1/editar");
});

test("o rodapé de edição por IA continua na tela", () => {
  view();

  expect(screen.getByTestId("ai-bar")).toBeInTheDocument();
});

test("o artefato ligado mostra a cápsula do tipo, com o nome do tipo para o leitor de tela", () => {
  view({ ...taskFixture({ id: "t1" }), artifacts: [noteLink("a1", "Pauta de negociação")] });

  const section = screen.getByRole("region", { name: "Artefatos" });
  expect(within(section).getByRole("img", { name: "Nota" })).toBeInTheDocument();
  expect(within(section).getByRole("link", { name: /Pauta de negociação/ })).toBeInTheDocument();
});

test("o pedido que criou a tarefa mostra o ícone do tipo do pedido, só o ícone e com o nome do tipo", () => {
  view(taskFixture({
    id: "t1",
    requests: [{ id: "req-1", name: "crie um almoço", kind: "request", relation: "generates", at: "2026-11-14T15:00:00.000Z" }],
  }));

  const region = screen.getByRole("region", { name: "Pedidos" });
  const mark = within(region).getByRole("img", { name: "Pedido" });
  expect(mark).toHaveAttribute("data-actor", "agent");
  expect(mark).toHaveAttribute("data-tone", "brand");
  // Só o ícone: o código do tipo (`request`) não aparece escrito.
  expect(within(region).queryByText("request")).not.toBeInTheDocument();
});
