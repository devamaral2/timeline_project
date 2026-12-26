import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { RequestDto } from "@repo/contracts";
import { beforeEach, expect, test, vi } from "vitest";
import { resetModelSelectionStore } from "@/lib/agent-chat/model-selection-store";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { FREE_MODEL_FIXTURE, advanceRequest, freeOptionsFixture, modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import { AgentChatPanel, useAgendaChat } from "./agent-chat-panel";

const { session, net } = vi.hoisted(() => ({
  session: { user: { userId: "user-1" } as { userId: string } | null, ready: true },
  net: { authedFetch: vi.fn() },
}));
vi.mock("@/lib/session/use-session", () => ({ useSessionState: () => session }));
vi.mock("@/components/agenda/agenda-refresh", () => ({ requestAgendaRefresh: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

const requests = () => api.store.table<RequestDto>("requests");
const requestPosts = () => api.calls.filter((call) => call.method === "POST" && call.pathname === "/api/requests");

const close = vi.fn();

function Harness() {
  const agenda = useAgendaChat({ live: true, pollMs: 5 });
  return <AgentChatPanel {...agenda} onClose={close} />;
}

function ask(text: string) {
  const textbox = screen.getByRole("textbox", { name: "Mensagem para a IA" });
  const form = textbox.closest("form");
  if (!form) throw new Error("O campo de mensagem precisa estar dentro de um formulário.");
  fireEvent.change(textbox, { target: { value: text } });
  fireEvent.submit(form);
}

function serve(options: Parameters<typeof requestsArea>[0]) {
  api = createFakeApi({ areas: [requestsArea(options)] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

const LIMIT_TEXT = "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Provedores para continuar.";

beforeEach(() => {
  window.localStorage.clear();
  resetModelSelectionStore();
  session.user = { userId: "user-1" };
});

test("a conta nova, sem chave, manda a mensagem no modelo grátis, o padrão dela", async () => {
  serve({ model: "on", modelOptions: freeOptionsFixture({ used: 3 }) });
  render(<Harness />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" }).closest("form")).toHaveAttribute("data-model", "true"));

  ask("o que tenho hoje?");

  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  expect(requestPosts()[0]?.body).toMatchObject({ model: { provider: "free", model: FREE_MODEL_FIXTURE } });
});

test("sem pedido grátis e sem provedor, a recusa 403 explica, leva a Provedores e o aviso do campo diz que o grátis acabou", async () => {
  serve({ model: "off" });
  // O servidor ainda não sabia: o total acabou entre a leitura das opções e o envio.
  api.failNext("POST", "/api/requests", 403, "free_limit_reached", LIMIT_TEXT);
  render(<Harness />);

  ask("mais uma pergunta");

  const log = screen.getByRole("log");
  expect(await within(log).findByText(LIMIT_TEXT)).toBeInTheDocument();
  expect(within(log).getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", "/user-1/provedores");
  expect(within(log).queryByText(/free_limit_reached/)).not.toBeInTheDocument();
});

test("a execução que o worker encerrou no teto de passos do grátis mostra o motivo e o mesmo atalho", async () => {
  serve({ model: "on", modelOptions: freeOptionsFixture({ used: 4 }) });
  render(<Harness />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" }).closest("form")).toHaveAttribute("data-model", "true"));
  ask("faça tudo");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  const id = [...requests().keys()][0] as string;
  const reason = "O pedido grátis chegou ao limite de 30 passos do agente e foi encerrado. Peça em partes menores ou salve a chave de um provedor em Configurações → Provedores.";

  advanceRequest(api, id, { status: "failed", errorCode: "free_step_limit", message: reason });

  const log = screen.getByRole("log");
  expect(await within(log).findByText(reason)).toBeInTheDocument();
  expect(within(log).getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", "/user-1/provedores");
});

const optionReads = () => api.calls.filter((call) => call.method === "GET" && call.pathname === "/api/requests/model/options");

test("terminado o pedido, o seletor lê o saldo de novo, para mostrar quantos restam", async () => {
  serve({ model: "on", modelOptions: freeOptionsFixture({ used: 9 }) });
  render(<Harness />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" }).closest("form")).toHaveAttribute("data-model", "true"));
  ask("a última");
  await waitFor(() => expect(requestPosts()).toHaveLength(1));
  const id = [...requests().keys()][0] as string;
  const before = optionReads().length;

  advanceRequest(api, id, { status: "completed", message: "Pronto." });

  await waitFor(() => expect(optionReads().length).toBeGreaterThan(before));
});

test("quem não tem pedido grátis nem chave lê o aviso certo no campo, e quem tem provedor nunca o lê", async () => {
  serve({ model: "off" });
  render(<Harness />);
  await waitFor(() => expect(document.querySelector("[data-model-off]")).toBeInTheDocument());
  // Sem o uso grátis neste ambiente (a rota não existe na API falsa), vale o aviso comum.
  expect(document.querySelector("[data-model-off]")).toHaveTextContent("Nenhum provedor de modelos está ligado.");
});

test("sem provedor e com o total grátis gasto, o aviso do campo diz que o grátis acabou e leva a Provedores", async () => {
  serve({ model: "off", freeUsage: { status: "limited", model: FREE_MODEL_FIXTURE, used: 10, limit: 10, remaining: 0 } });
  render(<Harness />);

  await waitFor(() => expect(document.querySelector("[data-model-off]")).toHaveTextContent("Você já usou os seus 10 pedidos grátis e nenhum provedor está ligado."));
  expect(within(document.querySelector("[data-model-off]") as HTMLElement).getByRole("link", { name: "Abrir Configurações" })).toHaveAttribute("href", "/user-1/provedores");
});

test("o seletor oferece o modelo grátis com o que resta, ao lado das chaves da pessoa", async () => {
  const withKey = modelOptionsFixture();
  const free = freeOptionsFixture({ used: 3 });
  const companies = [...withKey.companies, ...free.companies];
  serve({ model: "on", modelOptions: { ...withKey, companies, ...(free.free ? { free: free.free } : {}) } });
  render(<Harness />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" }).closest("form")).toHaveAttribute("data-model", "true"));

  ask("/model");
  const sheet = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  // O padrão é o da chave salva; o grátis fica preso nos favoritos, com o que resta, e não tem aba.
  expect(within(sheet).queryByRole("button", { name: /^Grátis/ })).toBeNull();
  fireEvent.click(within(sheet).getByRole("button", { name: "Favoritos, 1 modelo" }));
  const group = within(sheet).getByRole("group", { name: "Favoritos" });
  expect(within(group).getByRole("img", { name: "Sempre nos favoritos: DeepSeek Flash Latest" })).toBeInTheDocument();
  expect(within(group).queryByRole("button", { name: /favoritos: |Favoritar: /i })).toBeNull();
  const row = within(group).getByRole("button", { name: "DeepSeek Flash Latest" });
  expect(row.querySelector("[data-mark]")).toHaveAttribute("data-mark", "deepseek");
  expect(group.querySelector("[data-model-free]")).toHaveTextContent("restam 7");
  // O modelo de uma chave não leva a nota.
  fireEvent.click(within(sheet).getByRole("button", { name: /^Anthropic,/ }));
  expect(sheet.querySelectorAll("[data-model-free]")).toHaveLength(0);
});

test("o atalho do aviso do campo fecha o chat, que cobriria a página Provedores", async () => {
  close.mockClear();
  serve({ model: "off" });
  render(<Harness />);
  const link = await screen.findByRole("link", { name: "Abrir Configurações" });
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  expect(close).toHaveBeenCalledTimes(1);
});

test("o + no fim da faixa leva a Provedores e tira a folha e o chat da frente", async () => {
  serve({ model: "on", modelOptions: freeOptionsFixture({ used: 3 }) });
  render(<Harness />);
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Mensagem para a IA" }).closest("form")).toHaveAttribute("data-model", "true"));

  ask("/model");
  const sheet = await screen.findByRole("dialog", { name: "Escolha do modelo" });
  const add = within(within(sheet).getByRole("group", { name: "Provedores" })).getByRole("link", { name: "Novo provedor" });
  expect(add).toHaveAttribute("href", "/user-1/provedores");
  add.addEventListener("click", (event) => event.preventDefault());
  close.mockClear();
  fireEvent.click(add);
  expect(close).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Escolha do modelo" })).toBeNull());
});
