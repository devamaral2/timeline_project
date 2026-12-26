import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getDefaultModel, listProviders, setDefaultModel } from "./providers";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

test("lista os provedores com GET /api/ai/providers", async () => {
  const body = { published: true, ready: true, providers: [] };
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }),
  );

  await expect(listProviders()).resolves.toEqual(body);
  expect(fetchMock).toHaveBeenCalledWith("/api/ai/providers", expect.objectContaining({ method: "GET", credentials: "same-origin" }));
});

test("le e grava o modelo padrao em /api/ai/default-model", async () => {
  const body = { default: { provider: "groq", model: "openai/gpt-oss-120b", effort: "low" }, status: "ready" } as const;
  const answer = () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  fetchMock.mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer());

  await expect(getDefaultModel()).resolves.toEqual(body);
  await expect(setDefaultModel(body.default)).resolves.toEqual(body);
  expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/ai/default-model", expect.objectContaining({ method: "GET" }));
  expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/ai/default-model", expect.objectContaining({ method: "PUT", body: JSON.stringify(body.default) }));
});
