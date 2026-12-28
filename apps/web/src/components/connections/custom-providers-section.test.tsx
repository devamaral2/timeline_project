import type { CustomProviderDto } from "@repo/contracts/custom-providers";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { ApiRequestError } from "@/lib/api/client-request";
import { CUSTOM_PROVIDER_TEXTS as TEXTS } from "@/lib/connections/custom-providers";

const api = vi.hoisted(() => ({ listCustomProviders: vi.fn(), createCustomProvider: vi.fn(), updateCustomProvider: vi.fn(), removeCustomProvider: vi.fn() }));
vi.mock("@/lib/api/custom-providers", () => api);
const vault = vi.hoisted(() => ({ saveVaultKey: vi.fn() }));
vi.mock("@/lib/api/vault", async (original) => ({ ...(await original<object>()), ...vault }));
const models = vi.hoisted(() => ({ loadModelOptions: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-chat/model-selection-store", async (original) => ({ ...(await original<object>()), ...models }));

const { CustomProvidersSection } = await import("./custom-providers-section");
const { useCustomProviders } = await import("./use-custom-providers");

const KEY = "sk-chave-de-teste-0123";
const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto =>
  ({ lastFour: "0123", status: "valid", checkFailed: false, savedAt: "2026-12-27T10:00:00Z", checkedAt: null, ...patch });
const exemplo = (patch: Partial<CustomProviderDto> = {}): CustomProviderDto => ({
  id: "custom-1", name: "Exemplo Models", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer", name: "Glimmer" }],
  connected: false, current: null, candidate: null, ...patch,
});
const refusal = (code: string) => new ApiRequestError("conflict", 409, "POST", "/api/ai/custom-providers", code);

function Section() {
  return <CustomProvidersSection state={useCustomProviders(true)} />;
}

beforeEach(() => {
  for (const fn of [...Object.values(api), ...Object.values(vault), models.loadModelOptions]) fn.mockReset();
  models.loadModelOptions.mockResolvedValue(undefined);
  api.listCustomProviders.mockResolvedValue({ ready: true, providers: [] });
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

async function fillNew() {
  render(<Section />);
  fireEvent.click(await screen.findByRole("button", { name: TEXTS.add }));
  type(TEXTS.name, "Exemplo Models");
  type(TEXTS.address, "https://models.example.com/v1/");
  type(`${TEXTS.modelId} 1`, "glimmer");
  type(`${TEXTS.modelName} 1`, "Glimmer");
  type(TEXTS.key, KEY);
}

test("adiciona o provedor, manda a chave só ao vault e mostra quando ela é aceita", async () => {
  api.createCustomProvider.mockResolvedValue(exemplo());
  vault.saveVaultKey.mockResolvedValue({ name: "custom-1", current: null, candidate: key({ status: "checking" }) });
  await fillNew();
  api.listCustomProviders.mockResolvedValue({ ready: true, providers: [exemplo({ connected: true, current: key() })] });
  press(TEXTS.submit);

  expect(await screen.findByText("Conferindo a chave...")).toBeInTheDocument();
  expect(api.createCustomProvider).toHaveBeenCalledWith({ name: "Exemplo Models", baseUrl: "https://models.example.com/v1/", models: [{ id: "glimmer", name: "Glimmer" }] });
  expect(vault.saveVaultKey).toHaveBeenCalledWith("custom-1", KEY);
  expect(JSON.stringify(api.createCustomProvider.mock.calls)).not.toContain(KEY);
  // Aceita, os modelos dele entram no seletor do chat sem recarregar a página.
  await waitFor(() => expect(models.loadModelOptions).toHaveBeenCalledWith(true), { timeout: 3000 });
  expect(screen.getByText("models.example.com/v1 · 1 modelo")).toBeInTheDocument();
});

test("um campo que não serve é apontado antes de qualquer pedido", async () => {
  await fillNew();
  type(TEXTS.address, "http://192.168.0.10/v1");
  press(TEXTS.submit);

  expect(await screen.findByRole("alert")).toHaveTextContent("Use um endereço público que comece com https://");
  expect(screen.getByLabelText(TEXTS.address)).toHaveFocus();
  expect(api.createCustomProvider).not.toHaveBeenCalled();
});

test("a recusa do servidor aparece no campo e nada do que foi digitado se perde", async () => {
  api.createCustomProvider.mockRejectedValue(refusal("custom_provider_name_taken"));
  await fillNew();
  press(TEXTS.submit);

  expect(await screen.findByRole("alert")).toHaveTextContent("Você já tem um provedor com esse nome.");
  expect(screen.getByLabelText(TEXTS.name)).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByLabelText(TEXTS.key)).toHaveValue(KEY);
  expect(vault.saveVaultKey).not.toHaveBeenCalled();
});

test("se só a chave falha, o provedor fica na lista, aberto para colar outra", async () => {
  api.createCustomProvider.mockResolvedValue(exemplo());
  vault.saveVaultKey.mockRejectedValue(new TypeError("offline"));
  await fillNew();
  press(TEXTS.submit);

  expect(await screen.findByText(/Exemplo Models foi adicionado, mas sem a chave\./)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Fechar Exemplo Models" })).toBeInTheDocument();
  expect(screen.getByRole("form", { name: "Editar Exemplo Models" })).toBeInTheDocument();
});

test("edita o nome e os modelos; o endereço só aparece", async () => {
  api.listCustomProviders.mockResolvedValue({ ready: true, providers: [exemplo({ connected: true, current: key() })] });
  api.updateCustomProvider.mockResolvedValue(exemplo({ name: "Exemplo", connected: true, current: key() }));
  render(<Section />);
  fireEvent.click(await screen.findByRole("button", { name: "Editar Exemplo Models" }));

  expect(screen.queryByLabelText(TEXTS.address)).toBeNull();
  expect(screen.getByText(TEXTS.addressLocked)).toBeInTheDocument();
  type(TEXTS.name, "Exemplo");
  press(TEXTS.addModel);
  type(`${TEXTS.modelId} 2`, "outro");
  press(TEXTS.save);

  expect(await screen.findByText("Exemplo salvo.")).toBeInTheDocument();
  expect(api.updateCustomProvider).toHaveBeenCalledWith("custom-1", { name: "Exemplo", models: [{ id: "glimmer", name: "Glimmer" }, { id: "outro" }] });
});

test("remover pede confirmação e tira o provedor da lista", async () => {
  api.listCustomProviders.mockResolvedValue({ ready: true, providers: [exemplo()] });
  api.removeCustomProvider.mockResolvedValue(undefined);
  render(<Section />);
  fireEvent.click(await screen.findByRole("button", { name: "Editar Exemplo Models" }));
  press(TEXTS.remove);
  expect(api.removeCustomProvider).not.toHaveBeenCalled();

  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: TEXTS.confirmRemove }));

  expect(await screen.findByText("Exemplo Models removido.")).toBeInTheDocument();
  expect(api.removeCustomProvider).toHaveBeenCalledWith("custom-1");
  expect(screen.getByText(TEXTS.empty)).toBeInTheDocument();
});

test("a leitura que falhou deixa tentar de novo, e no limite o botão de adicionar some", async () => {
  api.listCustomProviders.mockRejectedValueOnce(new TypeError("offline"));
  api.listCustomProviders.mockResolvedValue({ ready: true, providers: Array.from({ length: 10 }, (_, index) => exemplo({ id: `custom-${index}`, name: `Provedor ${index}` })) });
  render(<Section />);

  expect(await screen.findByText(TEXTS.loadFailed)).toBeInTheDocument();
  press(TEXTS.retry);
  expect(await screen.findByText("Provedor 9")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: TEXTS.add })).toBeNull();
});
