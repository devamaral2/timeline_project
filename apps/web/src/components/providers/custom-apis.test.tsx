import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CUSTOM_PROVIDER_LIMIT_CODE } from "@repo/contracts/providers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetModelSelectionStore } from "@/lib/agent-chat/model-selection-store";
import { ApiError } from "@/lib/api/authed-fetch";
import { type FakeApi, type FakeResult, createFakeApi } from "@/test/fake-api";
import { machinesArea } from "@/test/fake-api/machines";
import { customProviderFixture, providerFixture, providerKeyFixture, providersArea, type ProvidersSeed, settleKey } from "@/test/fake-api/providers";
import { requestsArea } from "@/test/fake-api/requests";
import { ProvidersScreen } from "./providers-screen";

// As APIs personalizadas da página "Provedores" (ADR 0098), contra a API falsa que valida pelos contratos.

const { net } = vi.hoisted(() => ({ net: { authedFetch: vi.fn() } }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;
const GROQ = providerFixture("groq", "Groq");
const KEY = "sk-teste-0000-abcd";

async function open(seed: ProvidersSeed = {}, answer?: (method: string, path: string) => FakeResult | undefined) {
  api = createFakeApi({ areas: [requestsArea({ model: "on" }), providersArea({ providers: [GROQ], ...seed }), machinesArea([])] });
  net.authedFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const other = answer?.(init?.method ?? "GET", path);
    if (other) throw new ApiError(other.status, "recusado", other.code);
    return api.authedFetch(path, init);
  });
  render(<ProvidersScreen userId="user-1" />);
  await screen.findByRole("heading", { level: 2, name: "APIs personalizadas" });
}

beforeEach(() => {
  net.authedFetch.mockReset();
  resetModelSelectionStore();
});
afterEach(() => vi.useRealTimers());

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name, { selector: "input" });
/** O campo da chave na linha da API de `fill`. */
const keyField = () => field(/chave de Modelos de Teste$/i);
const type = (name: string | RegExp, value: string) => fireEvent.change(field(name), { target: { value } });
const writes = () => api.calls.filter((call) => call.method !== "GET").map(({ method, pathname, body }) => ({ method, pathname, body }));
const listOf = (name: string) => screen.getByRole("list", { name });

function fill() {
  press("Adicionar API");
  type("Nome", "Modelos de Teste");
  type("Endereço", "https://models.exemplo.com/v1");
  type("Id do modelo", "modelo-grande");
  type("Nome (opcional)", "Modelo Grande");
}

const MODEL = { id: "modelo-grande", name: "Modelo Grande", reasoning: false, images: false, contextWindow: 128_000, maxTokens: 16_384 };

test("adicionar uma API com a chave: cadastra, salva a chave no vault com o id dela e abre a linha conferindo", async () => {
  await open();
  fill();
  type("Chave de API", KEY);
  press("Adicionar");

  await screen.findByText("Conferindo...");
  expect(writes()).toEqual([
    {
      method: "POST", pathname: "/api/ai/custom-providers",
      body: { name: "Modelos de Teste", baseUrl: "https://models.exemplo.com/v1", api: "openai-completions", authHeader: true, models: [MODEL] },
    },
    { method: "PUT", pathname: "/api/ai/vault/custom-1", body: { value: KEY } },
  ]);
  const apis = listOf("APIs personalizadas");
  expect(within(apis).getByRole("button", { name: /^Modelos de Teste/ })).toHaveAttribute("aria-expanded", "true");
  expect(apis).toHaveTextContent("models.exemplo.com/v1");
  expect(apis).toHaveTextContent("OpenAI, Chat Completions · 1 modelo");
  // A lista de serviços do catálogo não a repete, e a chave não fica em campo nenhum.
  expect(listOf("Para ligar")).not.toHaveTextContent("Modelos de Teste");
  expect([...document.querySelectorAll("input")].some((input) => input.value === KEY)).toBe(false);
});

test("a chave aceita leva a API para Ligados; a API sem resposta diz o que conferir", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  fill();
  type("Chave de API", KEY);
  press("Adicionar");
  await screen.findByText("Conferindo...");

  settleKey(api.store, "custom-1", "no_answer");
  await act(() => vi.advanceTimersByTimeAsync(1100));
  expect(await screen.findByText(/^A API não respondeu como esperado\. Confira o endereço/)).toBeInTheDocument();

  type("Nova chave de Modelos de Teste", KEY);
  press("Salvar a chave de Modelos de Teste");
  await screen.findByText("Conferindo...");
  settleKey(api.store, "custom-1", "valid");
  await act(() => vi.advanceTimersByTimeAsync(1100));
  await waitFor(() => expect(listOf("Ligados")).toHaveTextContent("Modelos de Teste"));
  expect(screen.queryByRole("list", { name: "APIs personalizadas" })).not.toBeInTheDocument();
});

test("a API fica cadastrada mesmo quando a chave não é salva, e a linha diz por quê, com a chave no campo para tentar de novo", async () => {
  let down = true;
  await open({}, (method) => (method === "PUT" && down ? { status: 500 } : undefined));
  fill();
  type("Chave de API", KEY);
  press("Adicionar");

  const line = await screen.findByRole("button", { name: /^Modelos de Teste/ });
  expect(line).toHaveAttribute("aria-expanded", "true");
  expect(await within(line.closest("li")!).findByRole("alert")).toHaveTextContent(/chave/);
  expect(keyField()).toHaveValue(KEY);

  down = false;
  press("Salvar a chave de Modelos de Teste");
  await waitFor(() => expect(keyField()).toHaveValue(""));
  expect(writes().at(-1)).toMatchObject({ method: "PUT", body: { value: KEY } });
});

test("a chave que não foi salva some ao fechar a linha e ao sair da página", async () => {
  await open({}, (method) => (method === "PUT" ? { status: 500 } : undefined));
  fill();
  type("Chave de API", KEY);
  press("Adicionar");
  const line = await screen.findByRole("button", { name: /^Modelos de Teste/ });
  expect(keyField()).toHaveValue(KEY);

  act(() => void window.dispatchEvent(new Event("pagehide")));
  expect(keyField()).toHaveValue("");

  fireEvent.click(line);
  fireEvent.click(line);
  expect(keyField()).toHaveValue("");
  expect(within(line.closest("li")!).queryByRole("alert")).toBeNull();
});

test("o que falta aparece no campo, com o foco nele, e nada vai para a API", async () => {
  await open();
  press("Adicionar API");
  expect(field("Nome")).toHaveFocus();

  press("Adicionar");
  expect(field("Nome")).toHaveFocus();
  expect(field("Nome")).toHaveAccessibleDescription("Dê um nome à API.");
  expect(field("Nome")).toBeInvalid();

  type("Nome", "Teste");
  type("Endereço", "http://10.0.0.1:8080/v1");
  press("Adicionar");
  expect(field("Endereço")).toHaveFocus();
  expect(field("Endereço")).toHaveAccessibleDescription(/precisa começar com https:\/\//);

  type("Endereço", "https://models.exemplo.com/v1");
  type("Id do modelo", "modelo-1");
  type("Contexto, em tokens", "muito");
  press("Adicionar");
  // O campo está em "Mais opções", que abre para mostrar o problema.
  expect(field("Contexto, em tokens")).toHaveFocus();
  expect(field("Contexto, em tokens").closest("details")).toHaveAttribute("open");
  expect(writes()).toEqual([]);
});

test("vários modelos e o formato da Anthropic, com a escolha de mandar também o Bearer", async () => {
  await open();
  fill();
  press("Adicionar modelo");
  const second = screen.getByRole("group", { name: "Modelo 2" });
  expect(within(second).getByLabelText("Id do modelo")).toHaveFocus();
  fireEvent.change(within(second).getByLabelText("Id do modelo"), { target: { value: "modelo-pequeno" } });
  fireEvent.click(within(second).getByLabelText("Lê imagens"));
  press("Adicionar modelo");
  press("Remover o modelo 3");
  expect(within(second).getByLabelText("Id do modelo")).toHaveFocus();

  expect(screen.getByText("A chave vai no cabeçalho Authorization: Bearer.")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("Anthropic, Messages"));
  fireEvent.click(screen.getByLabelText("Mandar a chave também em Authorization: Bearer"));
  press("Adicionar");

  await screen.findByRole("button", { name: /^Modelos de Teste/ });
  expect(writes()).toEqual([expect.objectContaining({
    method: "POST",
    body: expect.objectContaining({
      api: "anthropic-messages", authHeader: false,
      models: [MODEL, { id: "modelo-pequeno", reasoning: false, images: true, contextWindow: 128_000, maxTokens: 16_384 }],
    }),
  })]);
});

test("a recusa do servidor fica no formulário, com o que foi digitado", async () => {
  await open({}, (method) => (method === "POST" ? { status: 409, code: CUSTOM_PROVIDER_LIMIT_CODE } : undefined));
  fill();
  press("Adicionar");
  expect(await screen.findByRole("alert")).toHaveTextContent("Você chegou ao limite de APIs personalizadas.");
  expect(field("Nome")).toHaveValue("Modelos de Teste");

  press("Cancelar");
  await waitFor(() => expect(screen.getByRole("button", { name: "Adicionar API" })).toHaveFocus());
});

test("editar muda o nome e os modelos, mostra o endereço sem deixar trocar e não pede a chave", async () => {
  const connected = customProviderFixture("custom-a", "Minha API", {}, { connected: true, current: providerKeyFixture() });
  await open({ providers: [GROQ, connected] });
  expect(listOf("Ligados")).toHaveTextContent("Minha API");
  press(/^Minha API/);
  press("Editar a API Minha API");

  const form = screen.getByRole("form", { name: "Editar a API Minha API" });
  expect(within(form).queryByLabelText("Endereço")).not.toBeInTheDocument();
  expect(within(form).queryByLabelText("Chave de API")).not.toBeInTheDocument();
  expect(form).toHaveTextContent("models.exemplo.com/v1");
  expect(form).toHaveTextContent("O endereço não muda, porque a chave salva é dele.");
  fireEvent.change(within(form).getByLabelText("Nome"), { target: { value: "API nova" } });
  fireEvent.click(within(form).getByLabelText("Aceita níveis de raciocínio"));
  fireEvent.click(within(form).getByRole("button", { name: "Salvar" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Editar a API API nova" })).toHaveFocus());
  expect(writes()).toEqual([{
    method: "PUT", pathname: "/api/ai/custom-providers/custom-a",
    body: {
      name: "API nova", api: "openai-completions", authHeader: true,
      models: [{ id: "modelo-1", name: "Modelo 1", reasoning: true, images: false, contextWindow: 128_000, maxTokens: 16_384 }],
    },
  }]);
  expect(listOf("Ligados")).toHaveTextContent("API nova");
});

test("remover pede confirmação, apaga o cadastro e leva o foco para Adicionar API", async () => {
  await open({ providers: [GROQ, customProviderFixture("custom-a", "Minha API")] });
  press(/^Minha API/);
  press("Remover a API Minha API");
  const dialog = screen.getByRole("alertdialog", { name: "Remover a API Minha API?" });
  expect(dialog).toHaveTextContent("O cadastro e a chave são apagados.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Remover a API Minha API" })).toHaveFocus());

  press("Remover a API Minha API");
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remover a API" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Adicionar API" })).toHaveFocus());
  expect(writes()).toEqual([{ method: "DELETE", pathname: "/api/ai/custom-providers/custom-a", body: undefined }]);
  expect(screen.queryByRole("button", { name: /^Minha API/ })).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("API Minha API removida.");
});

test("a chave digitada no cadastro some ao sair da página", async () => {
  await open();
  fill();
  type("Chave de API", KEY);
  act(() => void window.dispatchEvent(new Event("pagehide")));
  expect(field("Chave de API")).toHaveValue("");
  expect(field("Nome")).toHaveValue("Modelos de Teste");
});
