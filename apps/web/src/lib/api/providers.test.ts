import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { listProviders } from "./providers";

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
