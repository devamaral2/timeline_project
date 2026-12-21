import { VAULT_NOT_READY_CODE } from "@repo/contracts/vault";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deleteVaultKey, listVaultKeys, saveVaultKey, VaultNotReadyError, VaultRateLimitError } from "./vault";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const ENTRY = { name: "openai", current: null, candidate: { lastFour: "abcd", status: "checking", checkFailed: false, savedAt: "2026-12-21T12:00:00Z", checkedAt: null } };

test("lista o vault com GET /api/ai/vault", async () => {
  fetchMock.mockResolvedValueOnce(json({ ready: true, keys: [] }));

  await expect(listVaultKeys()).resolves.toEqual({ ready: true, keys: [] });
  expect(fetchMock).toHaveBeenCalledWith("/api/ai/vault", expect.objectContaining({ method: "GET", credentials: "same-origin" }));
});

test("salva a chave no corpo de PUT /api/ai/vault/:name, nunca no endereço", async () => {
  fetchMock.mockResolvedValueOnce(json(ENTRY, 202));
  const secret = "sk-nova-chave-0123456789";

  await expect(saveVaultKey("openai", secret)).resolves.toEqual(ENTRY);

  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("/api/ai/vault/openai");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(String(init.body))).toEqual({ value: secret });
  expect(url).not.toContain(secret);
});

test("o id de um provedor do catálogo também vai no caminho", async () => {
  fetchMock.mockResolvedValueOnce(json({ ...ENTRY, name: "groq" }, 202));

  await saveVaultKey("groq", "sk-chave-groq-0123456789");

  expect(fetchMock).toHaveBeenCalledWith("/api/ai/vault/groq", expect.objectContaining({ method: "PUT" }));
});

test("o limite de gravação vira VaultRateLimitError com a espera do corpo", async () => {
  fetchMock.mockResolvedValueOnce(json({ error: "Muitas chaves.", retryAfterSeconds: 1800 }, 429));

  const error = await saveVaultKey("openai", "sk-chave-0123456789").catch((cause: unknown) => cause);

  expect(error).toBeInstanceOf(VaultRateLimitError);
  expect((error as VaultRateLimitError).retryAfterSeconds).toBe(1800);
});

test("o 503 de vault não pronto vira VaultNotReadyError", async () => {
  fetchMock.mockResolvedValueOnce(json({ error: "O vault não está pronto.", code: VAULT_NOT_READY_CODE }, 503));

  await expect(saveVaultKey("openai", "sk-chave-0123456789")).rejects.toBeInstanceOf(VaultNotReadyError);
});

test("apaga por DELETE /api/ai/vault/:name e aceita 204", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

  await expect(deleteVaultKey("openai")).resolves.toBeUndefined();
  expect(fetchMock).toHaveBeenCalledWith("/api/ai/vault/openai", expect.objectContaining({ method: "DELETE" }));
});
