import { beforeEach, expect, test, vi } from "vitest";
import { type FakeApi, createFakeApi } from "@/test/fake-api";
import { modelOptionsFixture, requestsArea } from "@/test/fake-api/requests";
import {
  chooseModel, chooseModelProvider, chooseModelEffort, currentModelSelection, loadModelOptions, modelSelectionStatus,
  resetModelSelection, resetModelSelectionStore, setModelSelection,
} from "./model-selection-store";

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

  chooseModelProvider("openai");
  chooseModel("gpt-6.2-mini");
  chooseModelEffort("high");

  expect(currentModelSelection()).toEqual({ provider: "openai", model: "gpt-6.2-mini", effort: "high" });
  expect(window.localStorage.getItem("braid.model-selection")).toBeNull();
});

test("voltar ao padrão (nova conversa) retoma o padrão do servidor depois de qualquer troca", async () => {
  await loadModelOptions();
  chooseModelProvider("openai");

  resetModelSelection();

  expect(currentModelSelection()).toEqual(modelOptionsFixture().default);
});

test("abrir uma conversa fixa o modelo dela no seletor, e um modelo fora das opções volta ao padrão", async () => {
  await loadModelOptions();

  setModelSelection({ provider: "openai", model: "gpt-6.2-mini", effort: "max" });
  expect(currentModelSelection()).toEqual({ provider: "openai", model: "gpt-6.2-mini", effort: "max" });

  setModelSelection({ provider: "anthropic", model: "claude-antigo", effort: "low" });
  expect(currentModelSelection()).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5", effort: "low" });
});

test("sem nenhum provedor o seletor fica desligado (off), e não com a escolha sumindo sem motivo", async () => {
  serve({});
  expect(modelSelectionStatus()).toBe("idle");

  await expect(loadModelOptions()).rejects.toThrow();

  expect(modelSelectionStatus()).toBe("off");
  expect(currentModelSelection()).toBeUndefined();
});
