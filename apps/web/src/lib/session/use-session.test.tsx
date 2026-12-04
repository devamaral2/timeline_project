import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RefreshOutcome } from "./refresh-session";
import { loadSession, resetSessionForTests, signIn, signOut, useSessionState } from "./use-session";

const { refreshSessionOutcome } = vi.hoisted(() => ({ refreshSessionOutcome: vi.fn(async (): Promise<RefreshOutcome> => "rejected") }));
vi.mock("./refresh-session", () => ({ refreshSessionOutcome }));

const USER = { userId: "user-1", name: "Ana", email: "ana@example.com" };

beforeEach(() => {
  resetSessionForTests();
  refreshSessionOutcome.mockReset().mockResolvedValue("rejected");
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("starts not ready and resolves the user from GET /api/session", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(USER)));

  const { result } = renderHook(() => useSessionState());

  expect(result.current).toEqual({ user: null, ready: false });
  await waitFor(() => expect(result.current).toEqual({ user: USER, ready: true }));
});

test("renews an expired access token before concluding nobody is signed in", async () => {
  refreshSessionOutcome.mockResolvedValue("renewed");
  vi.mocked(fetch)
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(USER)));

  const { result } = renderHook(() => useSessionState());

  await waitFor(() => expect(result.current).toEqual({ user: USER, ready: true }));
});

test("is ready with no user when there is no session", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));

  const { result } = renderHook(() => useSessionState());

  await waitFor(() => expect(result.current).toEqual({ user: null, ready: true }));
});

test("signing in and out updates every subscriber", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }));
  const { result } = renderHook(() => useSessionState());
  await waitFor(() => expect(result.current.ready).toBe(true));

  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(USER)));
  await act(async () => {
    await expect(signIn("ana@example.com", "secret")).resolves.toEqual({ ok: true, user: USER });
  });
  expect(result.current.user).toEqual(USER);

  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));
  await act(() => signOut());
  expect(result.current).toEqual({ user: null, ready: true, ended: "signed_out" });
  expect(fetch).toHaveBeenLastCalledWith("/api/session/logout", expect.objectContaining({ method: "POST" }));
});

test("sign in tells wrong credentials apart from rate limiting and outages", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(signIn("a@b.c", "x")).resolves.toEqual({ ok: false, reason: "invalid_credentials" });

  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(signIn("a@b.c", "x")).resolves.toEqual({ ok: false, reason: "rate_limited" });

  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(signIn("a@b.c", "x")).resolves.toEqual({ ok: false, reason: "unavailable" });

  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await expect(signIn("a@b.c", "x")).resolves.toEqual({ ok: false, reason: "unavailable" });
});

async function signedInHook() {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify(USER)));
  const hook = renderHook(() => useSessionState());
  await waitFor(() => expect(hook.result.current.user).toEqual(USER));
  return hook;
}

test("a session whose refresh is rejected in the middle of use ends as expired", async () => {
  const { result } = await signedInHook();

  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  await act(() => loadSession());

  expect(result.current).toEqual({ user: null, ready: true, ended: "expired" });
});

test("an Auth outage in the middle of use does not end the session", async () => {
  const { result } = await signedInHook();

  refreshSessionOutcome.mockResolvedValue("unavailable");
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  await act(() => loadSession());
  expect(result.current.user).toEqual(USER);

  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));
  await act(() => loadSession());
  expect(result.current.user).toEqual(USER);

  vi.mocked(fetch).mockRejectedValue(new Error("offline"));
  await act(() => loadSession());
  expect(result.current.user).toEqual(USER);
});

test("a later probe that still finds nobody keeps the reason the session ended", async () => {
  const { result } = await signedInHook();

  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  await act(() => loadSession());
  expect(result.current).toEqual({ user: null, ready: true, ended: "expired" });

  await act(() => loadSession());
  expect(result.current).toEqual({ user: null, ready: true, ended: "expired" });

  vi.mocked(fetch).mockRejectedValue(new Error("offline"));
  await act(() => loadSession());
  expect(result.current).toEqual({ user: null, ready: true, ended: "expired" });
});

test("a read-only visitor whose link stopped working is not told the session expired", async () => {
  const visitor = { ...USER, readOnly: true };
  vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(visitor)));
  const { result } = renderHook(() => useSessionState());
  await waitFor(() => expect(result.current.user).toEqual(visitor));

  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  await act(() => loadSession());

  expect(result.current).toEqual({ user: null, ready: true, ended: "signed_out" });
});
