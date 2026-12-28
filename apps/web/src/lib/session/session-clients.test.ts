import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { revokeAccessKey } from "@/lib/access-keys/access-keys-client";
import { createLocalModelsPairing } from "@/lib/machines/pairing-client";
import { refreshSession } from "./refresh-session";
import { createShareLink, revokeShareLink } from "./share-link-client";
import { leaveSharedView, signOut } from "./use-session";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

test.each([
  ["renovar", () => refreshSession(), "/api/session/refresh", "POST"],
  ["sair", () => signOut(), "/api/session/logout", "POST"],
  ["sair da visualizacao por link", () => leaveSharedView(), "/api/session/share", "DELETE"],
  ["criar o link da agenda", () => createShareLink(), "/api/session/share-link", "POST"],
  ["revogar o link da agenda", () => revokeShareLink(), "/api/session/share-link", "DELETE"],
  ["gerar o codigo do programa dos modelos", () => createLocalModelsPairing(), "/api/session/local-models-pairing", "POST"],
  ["revogar uma chave", () => revokeAccessKey("key-1"), "/api/session/access-keys?id=key-1", "DELETE"],
])("%s manda corpo JSON, que a rota exige", async (_label, act, path, method) => {
  await act();

  expect(fetchMock).toHaveBeenCalledWith(path, expect.objectContaining({ method, headers: { "content-type": "application/json" }, body: "{}" }));
});
