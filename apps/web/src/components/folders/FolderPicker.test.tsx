import type { MachineDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "@/lib/api/authed-fetch";
import { createFakeApi, type FakeApi } from "@/test/fake-api";
import { type FakeDisk, machineFixture, machinesArea } from "@/test/fake-api/machines";
import { projectsArea } from "@/test/fake-api/projects";
import { projectFixture } from "@/test/project-fixture";
import { FolderPicker } from "./FolderPicker";

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

const DISK: FakeDisk = {
  Documentos: {}, projetos: {}, "projetos/braid": { repository: true }, "projetos/site": { repository: true, projectId: "p-site" }, "projetos/braid/apps": {},
};
const PC = machineFixture();
const LAPTOP = machineFixture({ id: "00000000-0000-4000-8000-000000000002", name: "notebook" });

let api: FakeApi;
const onUse = vi.fn();
const onExpired = vi.fn();

function serve(machines: MachineDto[], disk: FakeDisk = DISK) {
  api = createFakeApi({ areas: [projectsArea, machinesArea(machines, disk)], seed: { projects: [projectFixture("p-site", "Site")] } });
  net.authedFetch.mockImplementation(api.authedFetch);
}

function open(machines: MachineDto[] = [PC]) {
  serve(machines);
  return render(<FolderPicker onUse={onUse} onExpired={onExpired} />);
}

beforeEach(() => {
  net.authedFetch.mockReset();
  onUse.mockReset();
  onExpired.mockReset();
});

const enter = async (name: string) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^Entrar em ${name}(,|$)`) }));
const trail = () => within(screen.getByRole("navigation", { name: "Caminho" }));

test("navega pelas pastas do computador ligado e usa uma, que não é a pasta pessoal", async () => {
  open();

  await screen.findByRole("button", { name: "Entrar em Documentos" });
  expect(screen.queryByRole("button", { name: "Usar esta pasta" })).toBeNull();
  await enter("projetos");
  const braid = await screen.findByRole("button", { name: /^Entrar em braid/ });
  expect(braid).toHaveAccessibleName("Entrar em braid, Repositório git");
  expect(screen.getByRole("button", { name: /Entrar em site,/ })).toHaveAccessibleName("Entrar em site, Repositório git · Projeto Site");
  fireEvent.click(braid);

  await screen.findByRole("button", { name: "Entrar em apps" });
  expect(trail().getByRole("button", { name: "braid" })).toHaveAttribute("aria-current", "location");
  await waitFor(() => expect(trail().getByRole("button", { name: "braid" })).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Usar esta pasta" }));

  expect(onUse.mock.calls).toEqual([[{ machine: { id: PC.id, name: "mesa-linux" }, path: "projetos/braid" }]]);

  fireEvent.click(trail().getByRole("button", { name: "Pasta pessoal" }));
  await screen.findByRole("button", { name: "Entrar em Documentos" });
  expect(screen.queryByRole("button", { name: "Usar esta pasta" })).toBeNull();
});

test("a pasta de outro projeto diz qual, e se usa também", async () => {
  open();

  await enter("projetos");
  await enter("site");

  expect(await screen.findByText("Esta pasta já é a do projeto Site. Dá para usá-la neste também.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Usar esta pasta" }));
  expect(onUse.mock.calls).toEqual([[{ machine: { id: PC.id, name: "mesa-linux" }, path: "projetos/site" }]]);
});

test("a pasta que já é a deste projeto não se usa de novo", async () => {
  serve([PC]);
  render(<FolderPicker projectId="p-site" onUse={onUse} onExpired={onExpired} />);

  await enter("projetos");
  await enter("site");

  expect(await screen.findByText("Esta pasta já é a do projeto Site neste computador.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Usar esta pasta" })).toBeNull();
});

test("diz a pasta em que a pessoa está, menos a pessoal e a que não abriu", async () => {
  serve([PC]);
  const onHere = vi.fn();
  render(<FolderPicker onUse={onUse} onHere={onHere} onExpired={onExpired} />);
  await screen.findByRole("button", { name: "Entrar em Documentos" });
  expect(onHere).toHaveBeenLastCalledWith(undefined);

  await enter("projetos");
  expect(onHere).toHaveBeenLastCalledWith({ machine: { id: PC.id, name: "mesa-linux" }, path: "projetos" });

  await screen.findByRole("button", { name: /Entrar em braid/ });
  api.failNext("POST", `/api/ai/machines/${PC.id}/folders`, 409, "folder_not_found");
  await enter("braid");
  await screen.findByRole("alert");
  expect(onHere).toHaveBeenLastCalledWith(undefined);
});

test("troca de computador e não deixa escolher o desligado", async () => {
  open([PC, LAPTOP, machineFixture({ id: "00000000-0000-4000-8000-000000000003", name: "velho", online: false })]);
  await enter("projetos");
  await screen.findByRole("button", { name: /Entrar em braid/ });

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
    serve([PC]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(await screen.findByRole("button", { name: "Entrar em Documentos" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Abrir o Candeia" })).toBeNull();
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

test("a pasta que sumiu mostra o motivo, e tentar de novo lê a mesma", async () => {
  open();
  await enter("projetos");
  await screen.findByRole("button", { name: /Entrar em braid/ });
  api.failNext("POST", `/api/ai/machines/${PC.id}/folders`, 409, "folder_not_found");
  await enter("braid");
  expect(await screen.findByRole("alert")).toHaveTextContent("Essa pasta não está mais no computador.");

  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
  expect(await screen.findByRole("button", { name: "Entrar em apps" })).toBeInTheDocument();
});

test("a sessão que terminou volta para quem usa a escolha", async () => {
  net.authedFetch.mockRejectedValue(new ApiError(401, "expirou"));
  render(<FolderPicker onUse={onUse} onExpired={onExpired} />);

  await waitFor(() => expect(onExpired).toHaveBeenCalledTimes(1));
});
