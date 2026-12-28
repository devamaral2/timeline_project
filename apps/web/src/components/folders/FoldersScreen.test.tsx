import type { MachineDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { currentPullRefresh } from "@/lib/navigation/pull-refresh";
import { setReadOnly } from "@/lib/session/read-only-store";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { type FakeDisk, machineFixture, machinesArea } from "@/test/fake-api/machines";
import { projectsArea } from "@/test/fake-api/projects";
import { projectFixture } from "@/test/project-fixture";
import { FoldersScreen } from "./FoldersScreen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/user-1/pastas",
}));

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const DISK: FakeDisk = {
  Documentos: {}, projetos: {}, "projetos/braid": { repository: true }, "projetos/site": { repository: true, projectId: "p-site" },
  "projetos/site-novo": {}, "projetos/braid/apps": {},
};
const SITE = projectFixture("p-site", "Site");
const PC = machineFixture();
const LAPTOP = machineFixture({ id: "00000000-0000-4000-8000-000000000002", name: "notebook" });

let api: FakeApi;

function open(machines: MachineDto[] = [PC], disk: FakeDisk = DISK) {
  api = createFakeApi({ areas: [projectsArea, machinesArea(machines, disk)], seed: { projects: [SITE] } });
  net.authedFetch.mockImplementation(api.authedFetch);
  return render(<FoldersScreen userId="user-1" />);
}

beforeEach(() => {
  net.authedFetch.mockReset();
});
afterEach(() => setReadOnly(false));

const enter = async (name: string) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^Entrar em ${name}(,|$)`) }));
const nameField = () => screen.findByRole("textbox", { name: "Nome do projeto" });
const opens = () => api.calls.filter((call) => call.pathname.endsWith("/folders/open")).map((call) => call.body);
const trail = () => within(screen.getByRole("navigation", { name: "Caminho" }));

test("navega pelas pastas do computador ligado e abre uma como projeto novo", async () => {
  open();

  await enter("projetos");
  const braid = await screen.findByRole("button", { name: /^Entrar em braid/ });
  expect(braid).toHaveAccessibleName("Entrar em braid, Repositório git");
  expect(screen.getByRole("button", { name: /Entrar em site,/ })).toHaveAccessibleName("Entrar em site, Repositório git · Projeto Site");
  fireEvent.click(braid);

  expect(await nameField()).toHaveValue("braid");
  expect(trail().getByRole("button", { name: "braid" })).toHaveAttribute("aria-current", "location");
  await waitFor(() => expect(trail().getByRole("button", { name: "braid" })).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Abrir como projeto" }));

  expect(await screen.findByText("braid está ligado a esta pasta no mesa-linux.")).toHaveAttribute("role", "status");
  expect(opens()).toEqual([{ path: "projetos/braid", name: "braid" }]);
  expect(screen.getByRole("link", { name: "Ver o projeto" }).getAttribute("href")).toMatch(/^\/user-1\/projetos\/.+\?de=%2Fuser-1%2Fpastas$/);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a pasta pessoal não se abre, e a trilha volta para ela", async () => {
  open();

  await enter("projetos");
  await nameField();
  fireEvent.click(trail().getByRole("button", { name: "Pasta pessoal" }));

  await screen.findByRole("button", { name: "Entrar em Documentos" });
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a pasta que já é um projeto mostra o projeto em vez do formulário", async () => {
  open();

  await enter("projetos");
  await enter("site");

  expect(await screen.findByText("Esta pasta já é o projeto Site neste computador.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver o projeto" })).toHaveAttribute("href", "/user-1/projetos/p-site?de=%2Fuser-1%2Fpastas");
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("o projeto que já tem outra pasta só troca depois do sim", async () => {
  open();
  await enter("projetos");
  await enter("site-novo");
  fireEvent.change(await nameField(), { target: { value: " Site " } });
  fireEvent.click(screen.getByRole("button", { name: "Abrir como projeto" }));

  const dialog = await screen.findByRole("alertdialog", { name: "Trocar a pasta de Site?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());

  fireEvent.click(screen.getByRole("button", { name: "Abrir como projeto" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Trocar a pasta" }));

  expect(await screen.findByText("Site está ligado a esta pasta no mesa-linux.")).toBeInTheDocument();
  expect(opens()).toEqual([
    { path: "projetos/site-novo", name: "Site" }, { path: "projetos/site-novo", name: "Site" }, { path: "projetos/site-novo", name: "Site", replace: true },
  ]);
});

test("nome vazio não sai do navegador", async () => {
  open();
  await enter("Documentos");
  fireEvent.change(await nameField(), { target: { value: "  " } });
  fireEvent.click(screen.getByRole("button", { name: "Abrir como projeto" }));

  expect(screen.getByRole("alert")).toHaveTextContent("de 1 a 60 caracteres");
  expect(opens()).toEqual([]);
});

test("troca de computador e não deixa escolher o desligado", async () => {
  open([PC, LAPTOP, machineFixture({ id: "00000000-0000-4000-8000-000000000003", name: "velho", online: false })]);
  await enter("projetos");
  await nameField();

  expect(screen.getByRole("button", { name: /mesa-linux/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /velho/ })).toBeDisabled();
  expect(screen.getByRole("button", { name: /velho/ })).toHaveTextContent("Desligado, ");
  fireEvent.click(screen.getByRole("button", { name: /notebook/ }));

  await screen.findByRole("button", { name: "Entrar em Documentos" });
  expect(api.calls.at(-1)).toMatchObject({ pathname: `/api/ai/machines/${LAPTOP.id}/folders`, body: { path: "" } });
});

test("a resposta atrasada de uma pasta não passa por cima da outra", async () => {
  open([PC, LAPTOP]);
  await screen.findByRole("button", { name: "Entrar em Documentos" });
  let late: () => void = () => {};
  net.authedFetch.mockImplementationOnce(async (...args: Parameters<FakeApi["authedFetch"]>) => {
    await new Promise<void>((resolve) => { late = resolve; });
    return api.authedFetch(...args);
  });
  await enter("projetos");
  fireEvent.click(screen.getByRole("button", { name: /notebook/ }));
  await screen.findByRole("button", { name: "Entrar em Documentos" });

  await act(async () => late());

  expect(screen.getByRole("button", { name: "Entrar em Documentos" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Entrar em braid/ })).toBeNull();
});

test.each([
  [[], /Instale o app Candeia/],
  [[machineFixture({ online: false })], /Nenhum computador ligado agora/],
] as const)("sem computador que responda, diz o que fazer e tenta de novo (%#)", async (machines, text) => {
  open([...machines]);

  expect(await screen.findByText(text)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(api.calls.every((call) => call.method === "GET")).toBe(true);
});

test("abrir o Candeia pela tela entra nas pastas quando o computador aparece", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36");
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    open([machineFixture({ online: false })]);
    fireEvent.click(await screen.findByRole("link", { name: "Abrir o Candeia" }));
    api = createFakeApi({ areas: [projectsArea, machinesArea([PC], DISK)], seed: { projects: [SITE] } });
    net.authedFetch.mockImplementation(api.authedFetch);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(await screen.findByRole("button", { name: "Entrar em Documentos" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Abrir o Candeia" })).toBeNull();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

test("a pasta que sumiu mostra o motivo, e puxar a tela lê de novo", async () => {
  open();
  await enter("projetos");
  await nameField();
  api.failNext("POST", `/api/ai/machines/${PC.id}/folders`, 409, "folder_not_found");
  await enter("braid");
  expect(await screen.findByRole("alert")).toHaveTextContent("Essa pasta não está mais no computador.");

  await act(async () => { await currentPullRefresh()?.(); });
  expect(await nameField()).toHaveValue("braid");
});

test("sessão que terminou pede para entrar de novo", async () => {
  net.authedFetch.mockRejectedValue(new ApiError(401, "expirou"));
  render(<FoldersScreen userId="user-1" />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão terminou.");
  expect(screen.getByRole("link", { name: "Entrar de novo" })).toHaveAttribute("href", "/");
});

test("quem veio pelo link da agenda não pede nada ao computador", () => {
  setReadOnly(true);
  open();

  expect(screen.getByText("Só quem entrou na conta abre pastas do computador.")).toBeInTheDocument();
  expect(net.authedFetch).not.toHaveBeenCalled();
});
