import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { sensitiveDataText } from "@repo/contracts";
import { dayTasksUrl } from "@repo/timeline";
import { ApiError, authedFetch } from "./authed-fetch";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("sends the request with same-origin credentials", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ items: [] })));

  await authedFetch(dayTasksUrl("2026-08-31"));

  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("/api/tasks?from="),
    expect.objectContaining({
      credentials: "same-origin",
    }),
  );
});

test("keeps the headers the caller asked for", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));

  await authedFetch("/api/tasks/task-1", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  expect(fetch).toHaveBeenCalledWith(
    "/api/tasks/task-1",
    expect.objectContaining({
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
    }),
  );
});

test("carries the code of a refusal that sends one", async () => {
  const body = JSON.stringify({ error: "Já há 20.", code: "scheduled_limit" });
  vi.mocked(fetch).mockResolvedValue(new Response(body, { status: 409 }));

  const error = await authedFetch("/api/requests/scheduled", { method: "POST" }).catch((cause: unknown) => cause);

  expect(error).toMatchObject({ status: 409, code: "scheduled_limit" });
});

test("carries the server text of a sensitive data refusal, with its kind", async () => {
  const text = sensitiveDataText("password");
  const body = JSON.stringify({ error: text, code: "sensitive_data", kind: "password" });
  vi.mocked(fetch).mockResolvedValue(new Response(body, { status: 400 }));

  const error = await authedFetch("/api/requests", { method: "POST" }).catch((cause: unknown) => cause);

  expect(error).toMatchObject({ status: 400, code: "sensitive_data", userText: text });
});

test.each(["free_limit_reached", "admin_only_model"])("carries the server text of the free usage refusal %s, which says the total and the way out", async (code) => {
  const text = "Você já usou os seus 10 pedidos grátis. Salve a chave de um provedor em Configurações → Modelos e agentes para continuar.";
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ error: text, code, used: 10, limit: 10 }), { status: 403 }));

  const error = await authedFetch("/api/requests", { method: "POST" }).catch((cause: unknown) => cause);

  expect(error).toMatchObject({ status: 403, code, userText: text });
});

test("carries the status of a failed response, and not only a message", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response("nope", { status: 503 }));

  const error = await authedFetch("/api/tasks").catch((thrown) => thrown);

  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(503);
});

test("reads nothing from a 204 — there is no body to parse", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));

  await expect(authedFetch("/api/tasks/task-1", { method: "DELETE" })).resolves.toBeUndefined();
});

describe("when the access token is refused", () => {
  const refresh = (status: number) => new Response(null, { status });
  const sessionCalls = () => vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/session");

  test("a rejected refresh asks the session again, so the guard can lead to the login", async () => {
    // Tudo responde 401: o pedido original e o refresh (o refresh recusado e o que encerra a sessao).
    vi.mocked(fetch).mockImplementation(async () => refresh(401));

    await expect(authedFetch("/api/tasks")).rejects.toBeInstanceOf(ApiError);

    expect(fetch).toHaveBeenCalledWith("/api/session/refresh", expect.objectContaining({ method: "POST" }));
    await vi.waitFor(() => expect(sessionCalls()).toHaveLength(1));
  });

  test("an Auth outage during the refresh leaves the session alone", async () => {
    vi.mocked(fetch).mockImplementation(async (path) => refresh(path === "/api/session/refresh" ? 503 : 401));

    await expect(authedFetch("/api/tasks")).rejects.toBeInstanceOf(ApiError);

    expect(sessionCalls()).toHaveLength(0);
  });
});
