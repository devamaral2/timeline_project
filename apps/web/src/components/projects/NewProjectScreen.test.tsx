import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { machineFixture, machinesArea } from "@/test/fake-api/machines";
import { projectsArea } from "@/test/fake-api/projects";
import { projectFixture } from "@/test/project-fixture";
import { NewProjectScreen } from "./NewProjectScreen";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/user-1/projetos/novo" }));

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const PC = machineFixture();
let api: FakeApi;

beforeEach(() => {
  router.replace.mockReset();
  api = createFakeApi({ areas: [projectsArea, machinesArea([PC], { projetos: {}, "projetos/braid": { repository: true, projectId: "p-outro" } })],
    seed: { projects: [projectFixture("p-outro", "outro")] } });
  net.authedFetch.mockReset().mockImplementation(api.authedFetch);
  render(<NewProjectScreen userId="user-1" />);
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Criar projeto" }));
const writes = () => api.calls.filter((call) => call.method === "POST" && !call.pathname.endsWith("/folders")).map(({ pathname, body }) => [pathname, body]);
const opened = () => expect(router.replace.mock.calls).toEqual([[expect.stringMatching(/^\/user-1\/projetos\/.+\?de=%2Fuser-1%2Fprojetos$/)]]);

async function chooseBraid() {
  fireEvent.click(screen.getByRole("radio", { name: "Pasta do computador" }));
  fireEvent.click(await screen.findByRole("button", { name: "Entrar em projetos" }));
  fireEvent.click(await screen.findByRole("button", { name: /Entrar em braid/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Usar esta pasta" }));
}

test("cria com a descrição e o repositório do GitHub, que aceita o endereço colado", async () => {
  type("Nome", " braid ");
  type("Descrição", " O app. ");
  type("Repositório do GitHub", "https://github.com/Ana/Braid.git");
  submit();

  await waitFor(opened);
  expect(writes()).toEqual([["/api/projects", { name: "braid", description: "O app.", repository: "ana/braid" }]]);
});

test("cria com uma pasta do computador, que sugere o nome, e liga a pasta ao projeto que nasceu", async () => {
  await chooseBraid();
  expect(screen.getByText("projetos/braid, no mesa-linux")).toBeInTheDocument();
  expect(screen.getByLabelText("Nome")).toHaveValue("braid");
  submit();

  await waitFor(opened);
  expect(writes()).toEqual([
    ["/api/projects", { name: "braid" }],
    [`/api/ai/machines/${PC.id}/folders/open`, { path: "projetos/braid", projectId: expect.any(String) }],
  ]);
});

test("entrar na pasta já a escolhe: cria com ela sem passar por \"Usar esta pasta\"", async () => {
  type("Nome", "Meu app");
  fireEvent.click(screen.getByRole("radio", { name: "Pasta do computador" }));
  await screen.findByRole("button", { name: "Entrar em projetos" });
  submit();
  expect(screen.getByRole("alert")).toHaveTextContent("Escolha uma pasta do computador.");

  fireEvent.click(screen.getByRole("button", { name: "Entrar em projetos" }));
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: /Entrar em braid/ }));
  submit();

  await waitFor(opened);
  expect(writes()).toEqual([
    ["/api/projects", { name: "Meu app" }],
    [`/api/ai/machines/${PC.id}/folders/open`, { path: "projetos/braid", projectId: expect.any(String) }],
  ]);
});

test("o nome que a pessoa já escreveu não troca pelo da pasta", async () => {
  type("Nome", "Meu app");
  await chooseBraid();
  expect(screen.getByLabelText("Nome")).toHaveValue("Meu app");
});

test("sem código, cria só com o nome", async () => {
  type("Nome", "Casa");
  fireEvent.click(screen.getByRole("radio", { name: "Sem código" }));
  submit();

  await waitFor(opened);
  expect(writes()).toEqual([["/api/projects", { name: "Casa" }]]);
});

test("se a pasta não liga, o projeto já existe: a tela diz e tenta só a pasta de novo", async () => {
  await chooseBraid();
  api.failNext("POST", `/api/ai/machines/${PC.id}/folders/open`, 409, "machine_no_answer");
  submit();

  expect(await screen.findByRole("alert")).toHaveTextContent("O projeto braid foi criado, mas a pasta não foi ligada.");
  expect(router.replace).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Ver o projeto" }).getAttribute("href")).toMatch(/^\/user-1\/projetos\//);
  fireEvent.click(screen.getByRole("button", { name: "Tentar ligar de novo" }));

  await waitFor(opened);
  expect(writes().filter(([path]) => path === "/api/projects")).toHaveLength(1);
});

test("o que falta não sai do navegador", async () => {
  submit();
  expect(screen.getByRole("alert")).toHaveTextContent("de 1 a 60 caracteres");
  expect(screen.getByLabelText("Nome")).toHaveFocus();

  type("Nome", "braid");
  type("Repositório do GitHub", "https://gitlab.com/ana/braid");
  submit();
  expect(screen.getByRole("alert")).toHaveTextContent("Escreva como dono/nome");
  expect(screen.getByLabelText("Repositório do GitHub")).toHaveFocus();

  fireEvent.click(screen.getByRole("radio", { name: "Pasta do computador" }));
  await screen.findByRole("button", { name: "Entrar em projetos" });
  submit();
  expect(screen.getByRole("alert")).toHaveTextContent("Escolha uma pasta do computador.");
  expect(writes()).toEqual([]);
});

test("nome repetido fica dito no campo, sem perder o que foi escrito", async () => {
  type("Nome", "Diario");
  type("Descrição", "Outra coisa");
  fireEvent.click(screen.getByRole("radio", { name: "Sem código" }));
  submit();

  expect(await screen.findByRole("alert")).toHaveTextContent("Você já tem um projeto com esse nome.");
  expect(screen.getByLabelText("Descrição")).toHaveValue("Outra coisa");
  expect(router.replace).not.toHaveBeenCalled();
});
