import type { CustomProviderDto } from "@repo/contracts/custom-providers";
import type { VaultKeyDto } from "@repo/contracts/vault";
import { expect, test } from "vitest";
import { type CustomProviderDraft, customProviderFailure, customProviderStatus, customProviderSummary, draftInput, draftProblem, CUSTOM_PROVIDER_TEXTS as TEXTS } from "./custom-providers";

const draft = (patch: Partial<CustomProviderDraft> = {}): CustomProviderDraft =>
  ({ name: "Exemplo", address: "https://models.example.com/v1", models: [{ id: "glimmer", name: "" }], key: "sk-0123456789", ...patch });
const key = (patch: Partial<VaultKeyDto> = {}): VaultKeyDto =>
  ({ lastFour: "abcd", status: "valid", checkFailed: false, savedAt: "2026-12-27T10:00:00Z", checkedAt: null, ...patch });
const provider = (patch: Partial<CustomProviderDto> = {}): CustomProviderDto =>
  ({ id: "custom-1", name: "Exemplo", baseUrl: "https://models.example.com/v1", models: [{ id: "glimmer", name: "Glimmer" }], connected: false, current: null, candidate: null, ...patch });

test("aponta o primeiro campo que falta ou não serve", () => {
  expect(draftProblem(draft(), false)).toBeUndefined();
  expect(draftProblem(draft({ name: " " }), false)?.field).toBe("name");
  for (const address of ["", "http://models.example.com/v1", "https://localhost/v1", "https://10.0.0.1/v1", "https://a.com:8443/v1"]) {
    expect(draftProblem(draft({ address }), false)?.field, address).toBe("address");
  }
  expect(draftProblem(draft({ models: [{ id: " ", name: "" }] }), false)?.text).toBe(TEXTS.modelMissing);
  expect(draftProblem(draft({ models: [{ id: "a", name: "" }, { id: "", name: "Sem id" }] }), false)?.text).toBe(TEXTS.modelMissing);
  expect(draftProblem(draft({ models: [{ id: "com espaço", name: "" }] }), false)?.text).toBe(TEXTS.modelSpaces);
  expect(draftProblem(draft({ key: "" }), false)?.field).toBe("key");
});

test("ao editar, o endereço e a chave ficam de fora", () => {
  expect(draftProblem(draft({ address: "", key: "" }), true)).toBeUndefined();
});

test("o que vai à API não leva linhas vazias nem espaços das pontas", () => {
  expect(draftInput(draft({ name: " Exemplo ", models: [{ id: " glimmer ", name: " Glimmer " }, { id: "", name: "" }, { id: "b", name: "" }] })))
    .toEqual({ name: "Exemplo", models: [{ id: "glimmer", name: "Glimmer" }, { id: "b" }] });
});

test("sem resposta, a situação diz o que conferir", () => {
  const silent = key({ status: "checking", checkFailed: true });
  expect(customProviderStatus(provider({ candidate: silent }))).toEqual({ text: TEXTS.noAnswer, alert: true });
  expect(customProviderStatus(provider({ current: key(), candidate: silent, connected: true }))).toEqual({ text: TEXTS.noAnswerNew, alert: true });
  expect(customProviderStatus(provider({ current: key(), connected: true })).alert).toBe(false);
});

test("o resumo da linha mostra o endereço e quantos modelos", () => {
  expect(customProviderSummary(provider())).toBe("models.example.com/v1 · 1 modelo");
  expect(customProviderSummary(provider({ models: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }))).toBe("models.example.com/v1 · 2 modelos");
});

test("a recusa da API cai no campo certo", () => {
  expect(customProviderFailure("custom_provider_address_invalid").field).toBe("address");
  expect(customProviderFailure("custom_provider_name_taken").field).toBe("name");
  expect(customProviderFailure("custom_provider_limit_reached")).toEqual({ text: expect.stringContaining("limite de 10") });
  expect(customProviderFailure("toString")).toEqual({ text: TEXTS.saveFailed });
  expect(customProviderFailure(undefined)).toEqual({ text: TEXTS.saveFailed });
});
