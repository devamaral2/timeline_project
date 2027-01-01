import type { ProjectDetailDto } from "@repo/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { getProject } from "@/lib/api/projects";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { artifactsArea } from "@/test/fake-api/artifacts";
import { type RepositoriesSeed, repositoriesArea } from "@/test/fake-api/external-repositories";
import { machineFixture, machinesArea } from "@/test/fake-api/machines";
import { projectsArea } from "@/test/fake-api/projects";
import { tasksArea } from "@/test/fake-api/tasks";
import { projectFixture } from "@/test/project-fixture";
import { ProjectCodeSection } from "./ProjectCodeSection";

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const PC = machineFixture();
const REPOSITORY = "/api/ai/repositories/ana/braid";
let api: FakeApi;

function Section({ first, readOnly }: { first: ProjectDetailDto; readOnly: boolean }) {
  const [project, setProject] = useState(first);
  return (
    <ProjectCodeSection
      userId="user-1"
      project={project}
      readOnly={readOnly}
      onSaved={(saved) => setProject((current) => ({ ...current, ...saved }))}
      onLinked={(computer) => setProject((current) => ({ ...current, computers: [computer] }))}
    />
  );
}

async function open({ repository = null, linked = false, readOnly = false, ...seed }: RepositoriesSeed & { repository?: string | null; linked?: boolean; readOnly?: boolean } = {}) {
  const code = { id: "p-braid", repository, computers: linked ? [{ id: PC.id, name: PC.name }] : [] };
  api = createFakeApi({
    areas: [
      projectsArea, tasksArea, artifactsArea, repositoriesArea(seed),
      machinesArea([PC], { projetos: {}, "projetos/braid": { projectId: linked ? "p-braid" : undefined }, "projetos/braid-novo": {} }),
    ],
    seed: {
      projects: [projectFixture("p-braid", "braid")],
      "project-descriptions": [code],
    },
  });
  net.authedFetch.mockReset().mockImplementation(api.authedFetch);
  const first = await getProject("p-braid", { taskLimit: 10, artifactLimit: 10 });
  render(<Section first={first} readOnly={readOnly} />);
}

beforeEach(() => {
  net.authedFetch.mockReset();
});

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const sole = () => screen.findByRole("switch", { name: "O agente trabalha sozinho neste repositório" });
const ready = async () => {
  const control = await sole();
  await waitFor(() => expect(control).toBeEnabled());
  return control;
};
const writes = () => api.calls.filter((call) => call.method !== "GET" && !call.pathname.endsWith("/folders")).map(({ method, pathname, body }) => [method, pathname, body]);
const type = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Repositório do GitHub" }), { target: { value } });

test("ligar um repositório só o grava no projeto: a chave do agente nasce desligada", async () => {
  await open();
  expect(screen.getByText("Nenhum repositório do GitHub.")).toBeInTheDocument();

  click("Ligar um repositório");
  type("nada");
  click("Salvar");
  expect(screen.getByRole("alert")).toHaveTextContent("Escreva como dono/nome");
  type("https://github.com/Ana/Braid");
  click("Salvar");

  expect(await screen.findByRole("link", { name: "Abrir ana/braid no GitHub" })).toHaveAttribute("href", "https://github.com/ana/braid");
  expect(await ready()).not.toBeChecked();
  expect(writes()).toEqual([["PATCH", "/api/projects/p-braid", { repository: "ana/braid" }]]);
});

test("a chave liga e desliga o trabalho sozinho no repositório", async () => {
  await open({ repository: "ana/braid" });
  fireEvent.click(await ready());
  await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
  expect(screen.getByText(/token do GitHub restrito/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Abrir Provedores" })).toHaveAttribute("href", "/user-1/provedores");

  fireEvent.click(await ready());
  await waitFor(() => expect(screen.getByRole("switch")).not.toBeChecked());
  expect(writes()).toEqual([["PUT", REPOSITORY, {}], ["DELETE", REPOSITORY, undefined]]);
});

test.each([
  ["público", { public: ["ana/braid"] }, "O repositório é público: o agente poderá publicar nele sem perguntar."],
  ["sem dar para conferir", { unknown: ["ana/braid"] }, "Não deu para conferir se o repositório é público."],
])("o repositório %s só libera depois do aviso", async (_name, seed, note) => {
  await open({ repository: "ana/braid", ...seed });
  fireEvent.click(await ready());
  const warning = await screen.findByRole("alertdialog", { name: "Deixar o agente trabalhar sozinho em ana/braid?" });
  expect(warning).toHaveTextContent(note);
  fireEvent.click(within(warning).getByRole("button", { name: "Cancelar" }));
  expect(await ready()).not.toBeChecked();

  fireEvent.click(await ready());
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Deixar mesmo assim" }));
  await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
  expect(writes().map(([, , body]) => body)).toEqual([{}, {}, { confirmed: true }]);
});

test("tirar o repositório liberado revoga antes de o tirar do projeto", async () => {
  await open({ repository: "ana/braid", chosen: [{ repository: "ana/braid" }] });
  expect(await ready()).toBeChecked();
  click("Tirar repositório");

  expect(await screen.findByText("Nenhum repositório do GitHub.")).toBeInTheDocument();
  expect(writes()).toEqual([["DELETE", REPOSITORY, undefined], ["PATCH", "/api/projects/p-braid", { repository: null }]]);
});

test("trocar o repositório não leva a liberação do antigo para o novo", async () => {
  await open({ repository: "ana/braid", chosen: [{ repository: "ana/braid" }] });
  await ready();
  click("Trocar repositório");
  type("ana/outro");
  click("Salvar");

  await screen.findByRole("link", { name: "Abrir ana/outro no GitHub" });
  expect(await ready()).not.toBeChecked();
  expect(writes()).toEqual([["DELETE", REPOSITORY, undefined], ["PATCH", "/api/projects/p-braid", { repository: "ana/outro" }]]);
});

test("se a revogação falha, o repositório continua no projeto e a tela diz", async () => {
  await open({ repository: "ana/braid", chosen: [{ repository: "ana/braid" }] });
  await ready();
  api.failNext("DELETE", REPOSITORY, 503);
  click("Tirar repositório");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mudar o repositório.");
  expect(screen.getByRole("link", { name: "Abrir ana/braid no GitHub" })).toBeInTheDocument();
  expect(writes().some(([method]) => method === "PATCH")).toBe(false);
});

test("se a permissão sai mas o projeto não muda, a chave mostra que ela saiu", async () => {
  await open({ repository: "ana/braid", chosen: [{ repository: "ana/braid" }] });
  await ready();
  api.failNext("PATCH", "/api/projects/p-braid", 503);
  click("Tirar repositório");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível mudar o repositório.");
  await waitFor(() => expect(screen.getByRole("switch")).toBeEnabled());
  expect(screen.getByRole("switch")).not.toBeChecked();
});

test("sem ler as liberações, a chave não finge estar desligada", async () => {
  await open({ repository: "ana/braid" });
  await ready();
  api.failNext("GET", "/api/ai/repositories", 503);
  click("Trocar repositório");
  click("Cancelar");

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível conferir se o agente trabalha sozinho");
  expect(screen.queryByRole("switch")).toBeNull();
  click("Tentar de novo");
  expect(await ready()).not.toBeChecked();
});

test("liga uma pasta do computador, e trocar a que havia pede o sim", async () => {
  await open({ linked: true });
  expect(screen.getByText("Pasta no mesa-linux")).toBeInTheDocument();
  click("Trocar a pasta");
  fireEvent.click(await screen.findByRole("button", { name: "Entrar em projetos" }));
  fireEvent.click(await screen.findByRole("button", { name: "Entrar em braid-novo" }));
  fireEvent.click(await screen.findByRole("button", { name: "Usar esta pasta" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Trocar a pasta de braid?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Trocar a pasta" }));

  expect(await screen.findByText("A pasta foi ligada no mesa-linux.")).toHaveAttribute("role", "status");
  expect(screen.queryByRole("navigation", { name: "Caminho" })).toBeNull();
  const body = { path: "projetos/braid-novo", projectId: "p-braid" };
  expect(writes().map(([, , sent]) => sent)).toEqual([body, { ...body, replace: true }]);
});

test("só leitura mostra o código e não oferece nada", async () => {
  await open({ repository: "ana/braid", linked: true, readOnly: true });
  expect(screen.getByRole("link", { name: "Abrir ana/braid no GitHub" })).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("switch")).toBeNull();
});
