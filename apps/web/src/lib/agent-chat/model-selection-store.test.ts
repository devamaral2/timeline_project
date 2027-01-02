import { beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import {
  chooseInConversation, chooseModelProvider, currentModelSelection, loadModelOptions, modelSelectionStatus,
  resetModelSelection, resetModelSelectionStore, setModelSelection,
} from "./model-selection-store";
import { EMPTY_MEMORY } from "@/lib/model-picker/rules";

const net = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("@/lib/api/authed-fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/authed-fetch")>()),
  authedFetch: net.authedFetch,
}));

let api: FakeApi;

function serve(options: Parameters<typeof requestsArea>[0] = { model: "on" }) {
  api = createFakeApi({ areas: [requestsArea(options)] });
  net.authedFetch.mockReset();
  net.authedFetch.mockImplementation(api.authedFetch);
}

beforeEach(() => {
  window.localStorage.clear();
  resetModelSelectionStore();
  serve();
});

test("a escolha inicial é o padrão do servidor, e uma escolha antiga guardada no aparelho não manda mais", async () => {
  window.localStorage.setItem("braid.model-selection", JSON.stringify({
    current: { provider: "openai", model: "gpt-6.2-mini", effort: "high" },
    models: { openai: "gpt-6.2-mini" },
  }));

  const options = await loadModelOptions();

  expect(currentModelSelection()).toEqual(options.default);
});

test("trocar provedor, modelo e esforço vale na hora e não grava a escolha no aparelho", async () => {
  await loadModelOptions();

  chooseInConversation({ asked: { provider: "openai", model: "gpt-6.2-mini", effort: "high" }, memory: EMPTY_MEMORY });

  expect(currentModelSelection()).toEqual({ provider: "openai", model: "gpt-6.2-mini", effort: "high" });
  expect(window.localStorage.getItem("braid.model-selection")).toBeNull();
});

test("voltar ao padrão (nova conversa) retoma o padrão do servidor depois de qualquer troca", async () => {
  await loadModelOptions();
  chooseModelProvider("openai");

  resetModelSelection();

  expect(currentModelSelection()).toEqual(modelOptionsFixture().default);
});

test("abrir uma conversa fixa o modelo dela no seletor, mesmo fora das opções: nada troca de provedor sozinho", async () => {
  await loadModelOptions();

  setModelSelection({ provider: "openai", model: "gpt-6.2-mini", effort: "max" });
  expect(currentModelSelection()).toEqual({ provider: "openai", model: "gpt-6.2-mini", effort: "max" });

  // Modelo aposentado ou chave apagada: o pedido vai com o modelo da conversa e o servidor responde o erro próprio.
  const retired = { provider: "groq", model: "modelo-velho", effort: "low" } as const;
  setModelSelection(retired);
  await loadModelOptions(true);
  expect(currentModelSelection()).toEqual(retired);
});

test("o comando de provedor retoma \"Não coletar meus dados\" de quem o ligou, como o seletor", async () => {
  await loadModelOptions();
  const refusing = { provider: "openrouter", model: "google/gemini-4-neon", effort: "low", noDataCollection: true } as const;
  chooseInConversation({ asked: refusing, memory: EMPTY_MEMORY });

  expect(chooseModelProvider("anthropic")).not.toHaveProperty("noDataCollection");
  expect(chooseModelProvider("openrouter")).toEqual(refusing);
});

test("sem escolha da pessoa, reler as opções acompanha o padrão novo do servidor", async () => {
  await loadModelOptions();
  const changed = { provider: "openai", model: "gpt-6.2-mini", effort: "high" } as const;
  serve({ model: "on", modelOptions: modelOptionsFixture({ default: changed }) });

  await loadModelOptions(true);

  expect(currentModelSelection()).toEqual(changed);
});

test("uma escolha feita pela pessoa numa conversa nova sobrevive à releitura das opções", async () => {
  await loadModelOptions();
  chooseModelProvider("openai");

  await loadModelOptions(true);

  expect(currentModelSelection()).toMatchObject({ provider: "openai" });
});

test("o computador escolhido que desliga continua escolhido: a conversa não passa para outro modelo em silêncio", async () => {
  await loadModelOptions();
  const mine = { provider: "machine-00000000-0000-4000-8000-000000000001", model: "bonsai-2-9b", effort: "none" } as const;
  chooseInConversation({ asked: mine, memory: EMPTY_MEMORY });

  await loadModelOptions(true);

  expect(currentModelSelection()).toEqual(mine);
});

test("o padrão da pessoa sem chave segue como o padrão: nada escolhe outro provedor por ela", async () => {
  const mine = { provider: "groq", model: "openai/gpt-oss-120b", effort: "medium" } as const;
  serve({ model: "on", modelOptions: modelOptionsFixture({ unavailableDefault: mine }) });

  const options = await loadModelOptions();

  expect(options.default).toEqual(mine);
  expect(currentModelSelection()).toEqual(mine);
});

test("sem nenhum provedor o seletor fica desligado (off), e não com a escolha sumindo sem motivo", async () => {
  serve({});
  expect(modelSelectionStatus()).toBe("idle");

  await expect(loadModelOptions()).rejects.toThrow();

  expect(modelSelectionStatus()).toBe("off");
  expect(currentModelSelection()).toBeUndefined();
});
