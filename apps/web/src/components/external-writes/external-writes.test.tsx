import type { ExternalWriteRequestDto } from "@repo/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { EXTERNAL_WRITES, externalWriteFixture, externalWritesArea, type ExternalWritesSeed } from "@/test/fake-api/external-writes";
import { RunExternalWrites } from "./external-writes";

/** O cartão do pedido de aprovação (ADR 0095): o que a pessoa lê antes de decidir e como acaba. */

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

function seed(...requests: ExternalWriteRequestDto[]) {
  api = createFakeApi({ areas: [externalWritesArea()], seed: { [EXTERNAL_WRITES]: requests } });
  net.authedFetch.mockReset().mockImplementation(api.authedFetch);
}

const card = (name: RegExp | string = /Fazer o merge/) => screen.findByRole("article", { name });
const decisions = () => api.calls.filter((call) => call.method === "POST").map((call) => call.pathname);
const sent = () => api.calls.filter((call) => call.method === "POST").map(({ pathname, body }) => ({ pathname, body }));
const ALWAYS = { name: "Sempre permitir neste repositório" };
const mergeAlways = { action: "Fazer o merge de um pull request", target: "ana/app" };
/** Um pedido que cabe liberar, com o GitHub de mentira que o teste quiser. */
function seedAllowable(github: ExternalWritesSeed = {}) {
  api = createFakeApi({ areas: [externalWritesArea(github)], seed: { [EXTERNAL_WRITES]: [externalWriteFixture({ id: "w1", alwaysAllow: mergeAlways })] } });
  net.authedFetch.mockReset().mockImplementation(api.authedFetch);
}

beforeEach(() => seed());

test("mostra a ação, o destino e cada parâmetro inteiro, com Aprovar e Recusar, e nada é decidido sozinho", async () => {
  const content = Array.from({ length: 40 }, (_, line) => `linha ${line} do arquivo`).join("\n");
  seed(externalWriteFixture({ id: "w1", action: "Fazer um commit na branch principal em ana/app (main)", fields: [{ label: "Arquivo a.md", value: content }] }));

  render(<RunExternalWrites runId="run-1" />);

  const shown = await card(/Fazer um commit na branch principal em ana\/app \(main\)/);
  expect(within(shown).getByText("Arquivo a.md")).toBeInTheDocument();
  expect(shown.querySelector("pre")).toHaveTextContent("linha 39 do arquivo");
  expect(shown.querySelector("pre")?.textContent).toBe(content);
  const expand = within(shown).getByRole("button", { name: "Ver tudo" });
  expect(expand).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(expand);
  expect(within(shown).getByRole("button", { name: "Ver menos" })).toHaveAttribute("aria-expanded", "true");
  expect(within(shown).getByRole("button", { name: "Aprovar" })).toBeEnabled();
  expect(within(shown).getByRole("button", { name: "Recusar" })).toBeEnabled();
  expect(within(shown).queryByText(/leu conteúdo de fora/)).toBeNull();
  expect(decisions()).toEqual([]);
});

test("avisa quando a execução leu conteúdo de fora antes de pedir", async () => {
  seed(externalWriteFixture({ id: "w1", readOutside: true }));

  render(<RunExternalWrites runId="run-1" />);

  expect(within(await card()).getByText(/O agente leu conteúdo de fora antes de pedir/)).toBeInTheDocument();
});

test("aprovar mostra a execução e, quando o worker termina, o resultado", async () => {
  seed(externalWriteFixture({ id: "w1" }));
  render(<RunExternalWrites runId="run-1" pollMs={20} />);

  fireEvent.click(within(await card()).getByRole("button", { name: "Aprovar" }));

  expect(await screen.findByText("Aprovado. Executando…")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
  await act(async () => {
    api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", status: "done", detail: "Pull request merged" }));
  });
  expect(await screen.findByText("Concluído")).toBeInTheDocument();
  expect(screen.getByText("Pull request merged")).toBeInTheDocument();
  expect(decisions()).toEqual(["/api/external-writes/w1/approval"]);
});

test("recusar diz que nada foi enviado", async () => {
  seed(externalWriteFixture({ id: "w1" }));
  render(<RunExternalWrites runId="run-1" />);

  fireEvent.click(within(await card()).getByRole("button", { name: "Recusar" }));

  expect(await screen.findByText("Recusado. Nada foi enviado.")).toBeInTheDocument();
  expect(decisions()).toEqual(["/api/external-writes/w1/rejection"]);
});

test("a falha ao decidir fica escrita no cartão, que segue esperando", async () => {
  seed(externalWriteFixture({ id: "w1" }));
  api.failNext("POST", "/api/external-writes/w1/approval", 500);
  render(<RunExternalWrites runId="run-1" />);

  fireEvent.click(within(await card()).getByRole("button", { name: "Aprovar" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível registrar a sua resposta");
  expect(screen.getByRole("button", { name: "Aprovar" })).toBeEnabled();
});

test("o que já foi decidido em outro lugar é relido", async () => {
  seed(externalWriteFixture({ id: "w1" }));
  render(<RunExternalWrites runId="run-1" />);
  const shown = await card();
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", status: "rejected" }));

  fireEvent.click(within(shown).getByRole("button", { name: "Aprovar" }));

  expect(await screen.findByText("Recusado. Nada foi enviado.")).toBeInTheDocument();
});

test.each([
  ["failed", "Falhou"],
  ["unknown", "Resultado desconhecido: confira no GitHub antes de pedir de novo."],
  ["expired", "Venceu sem resposta. Nada foi enviado."],
] as const)("o pedido %s diz como acabou, sem botões", async (status, text) => {
  seed(externalWriteFixture({ id: "w1", status }));

  render(<RunExternalWrites runId="run-1" />);

  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
});

test("o pedido anulado diz que não vale mais e por quê, sem botões", async () => {
  seed(externalWriteFixture({ id: "w1", status: "expired", detail: "A execução que pediu isto foi cancelada. Nada foi enviado." }));

  render(<RunExternalWrites runId="run-1" />);

  expect(await screen.findByRole("status")).toHaveTextContent("Não vale mais.");
  expect(screen.getByText("A execução que pediu isto foi cancelada. Nada foi enviado.")).toBeInTheDocument();
  expect(screen.queryByText(/Venceu/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
});

test("um cartão para cada pedido; sem pedido, nada", async () => {
  seed(externalWriteFixture({ id: "w1" }), externalWriteFixture({ id: "w2", action: "Criar uma issue em ana/app" }), externalWriteFixture({ id: "w3", runId: "outra" }));
  const { container, unmount } = render(<RunExternalWrites runId="run-1" />);

  await card();
  expect(screen.getAllByRole("article")).toHaveLength(2);
  unmount();

  render(<RunExternalWrites runId="sem-pedido" />);
  await waitFor(() => expect(api.calls.at(-1)?.query).toEqual({ runId: "sem-pedido" }));
  expect(screen.queryByRole("article")).toBeNull();
  expect(container).toBeEmptyDOMElement();
});

test("a execução que espera a aprovação diz quando os pedidos não carregam, e tenta de novo", async () => {
  seed(externalWriteFixture({ id: "w1" }));
  api.failNext("GET", "/api/external-writes", 500);
  render(<RunExternalWrites runId="run-1" waiting />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar os pedidos de aprovação.");
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

  expect(await card()).toBeInTheDocument();
});

test("sem o que liberar, o cartão não oferece Sempre permitir", async () => {
  seed(externalWriteFixture({ id: "w1" }));

  render(<RunExternalWrites runId="run-1" />);

  expect(within(await card()).getByRole("button", { name: "Aprovar" })).toBeInTheDocument();
  expect(screen.queryByRole("button", ALWAYS)).toBeNull();
});

test("Sempre permitir diz o que libera, aprova o pedido e libera", async () => {
  seedAllowable();
  render(<RunExternalWrites runId="run-1" />);
  const shown = await card();
  expect(shown).toHaveTextContent("Sempre permitir libera “Fazer o merge de um pull request” em ana/app, sem perguntar de novo.");

  fireEvent.click(within(shown).getByRole("button", ALWAYS));

  expect(await screen.findByText("Aprovado. Executando…")).toBeInTheDocument();
  expect(sent()).toEqual([{ pathname: "/api/external-writes/w1/permission", body: {} }]);
});

test.each([
  ["público", { public: ["ana/app"] }, "O repositório é público: o agente poderá fazer isto nele sem perguntar."],
  ["que não deu para conferir", { unknown: ["ana/app"] }, "Não deu para conferir se o repositório é público. Se for, o agente poderá fazer isto nele sem perguntar."],
])("o repositório %s mostra o aviso antes de liberar; cancelar não grava nada", async (_name, github, warning) => {
  seedAllowable(github);
  render(<RunExternalWrites runId="run-1" />);

  fireEvent.click(within(await card()).getByRole("button", ALWAYS));

  expect(await screen.findByRole("alert")).toHaveTextContent(warning);
  expect(screen.queryByRole("button", { name: "Aprovar" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Aprovar" })).toBeEnabled();

  fireEvent.click(screen.getByRole("button", ALWAYS));
  fireEvent.click(await screen.findByRole("button", { name: "Liberar mesmo assim" }));

  expect(await screen.findByText("Aprovado. Executando…")).toBeInTheDocument();
  expect(sent().map((call) => call.body)).toEqual([{}, {}, { confirmed: true }]);
});

test("o Sempre permitir de um pedido já decidido em outro lugar diz que nada foi liberado", async () => {
  seedAllowable();
  render(<RunExternalWrites runId="run-1" />);
  const shown = await card();
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", status: "done", alwaysAllow: mergeAlways }));

  fireEvent.click(within(shown).getByRole("button", ALWAYS));

  expect(await screen.findByText("Concluído")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Este pedido de aprovação já tinha sido decidido: nada novo foi liberado.");
  expect(screen.queryByRole("button", ALWAYS)).toBeNull();
});

test("o Sempre permitir de um pedido que deixou de valer mostra o motivo, sem dizer que alguém o decidiu", async () => {
  seedAllowable();
  render(<RunExternalWrites runId="run-1" />);
  const shown = await card();
  const detail = "A execução que pediu isto foi cancelada. Nada foi enviado.";
  api.store.table<ExternalWriteRequestDto>(EXTERNAL_WRITES).set("w1", externalWriteFixture({ id: "w1", status: "expired", detail, alwaysAllow: mergeAlways }));

  fireEvent.click(within(shown).getByRole("button", ALWAYS));

  expect(await screen.findByText(detail)).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Não vale mais.");
  expect(screen.queryByRole("alert")).toBeNull();
});
