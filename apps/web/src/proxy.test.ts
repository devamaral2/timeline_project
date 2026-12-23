// @vitest-environment node
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { config, proxy } from "./proxy";

function forwardedAuthorization(response: Response): string | null {
  // O Next sinaliza os headers reescritos com o prefixo x-middleware-request-.
  return response.headers.get("x-middleware-request-authorization");
}

test("turns the access cookie into a bearer for the Nest API", () => {
  const request = new NextRequest("http://web.test/api/tasks", { headers: { cookie: "braid_access=access-1" } });

  expect(forwardedAuthorization(proxy(request))).toBe("Bearer access-1");
});

test("drops an Authorization header the browser sent on its own", () => {
  const request = new NextRequest("http://web.test/api/tasks", { headers: { authorization: "Bearer forged" } });

  const response = proxy(request);

  expect(forwardedAuthorization(response)).toBeNull();
  expect(response.headers.get("x-middleware-override-headers")).not.toContain("authorization");
});

test("leaves the session route handlers alone", () => {
  const request = new NextRequest("http://web.test/api/session/refresh", { headers: { cookie: "braid_access=access-1" } });

  expect(forwardedAuthorization(proxy(request))).toBeNull();
});

const page = (path = "/u1/notas", headers: Record<string, string> = {}) => proxy(new NextRequest(`http://web.test${path}`, { headers }));
const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? "")?.[1];

test("gives each page its own script code, in the policy the browser gets and in the one Next renders with", () => {
  const response = page();
  const policy = response.headers.get("content-security-policy");
  const nonce = nonceOf(policy);

  expect(nonce).toMatch(/^[A-Za-z0-9+/=]{22,}$/);
  expect(policy).toContain("frame-ancestors 'none'");
  expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
  expect(response.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
  expect(nonceOf(page().headers.get("content-security-policy"))).not.toBe(nonce);
});

test("ignores a script code or a policy the browser sent on its own", () => {
  const response = page("/", { "x-nonce": "forged", "content-security-policy": "script-src 'nonce-forged'", "content-security-policy-report-only": "script-src 'nonce-forged'" });

  expect(response.headers.get("x-middleware-request-x-nonce")).not.toBe("forged");
  expect(response.headers.get("x-middleware-request-content-security-policy")).not.toContain("forged");
  expect(response.headers.get("x-middleware-override-headers")).not.toContain("content-security-policy-report-only");
});

test("strips the browser's Authorization on the bare /api too", () => {
  const response = proxy(new NextRequest("http://web.test/api", { headers: { authorization: "Bearer forged" } }));

  expect(response.headers.get("x-middleware-override-headers")).not.toContain("authorization");
});

test("keeps API answers without a page policy", () => {
  const response = proxy(new NextRequest("http://web.test/api/tasks"));

  expect(response.headers.get("content-security-policy")).toBeNull();
});

const cookie = { cookie: "braid_access=access-1" };
const write = (headers: Record<string, string>, method = "POST", path = "/api/tasks") =>
  proxy(new NextRequest(`http://web.test${path}`, { method, headers: { host: "web.test", ...headers }, ...(method === "GET" ? {} : { body: "{}" }) }));

test("a escrita com cookie so muda estado pela origem do app ou da extensao", () => {
  expect(forwardedAuthorization(write({ ...cookie, origin: "http://web.test" }))).toBe("Bearer access-1");
  // Atras do proxy HTTPS o Host e o nome publico; o esquema nao entra, o nome tem de bater.
  expect(forwardedAuthorization(write({ host: "web.example.test", ...cookie, origin: "https://web.example.test" }))).toBe("Bearer access-1");
  expect(forwardedAuthorization(write({ ...cookie, origin: "chrome-extension://mbcgppapihocldielonkhgocecldgaig" }))).toBe("Bearer access-1");

  for (const headers of [
    cookie,
    { ...cookie, origin: "https://evil.example" },
    { ...cookie, origin: "https://web.test.evil.example" },
    { ...cookie, origin: "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
  ]) {
    expect(write(headers).status, JSON.stringify(headers)).toBe(403);
  }
  // Leitura (o SSE inclusive) e pedido sem cookie nao precisam de Origin.
  expect(forwardedAuthorization(write(cookie, "GET"))).toBe("Bearer access-1");
  expect(forwardedAuthorization(write(cookie, "GET", "/api/agent-runs/a/stream"))).toBe("Bearer access-1");
  expect(write({}).status).toBe(200);
});

// So a rota dos avisos fica fora: um vizinho dela ainda vai para a API, e sem o proxy levaria o Authorization do navegador.
test.each(["/", "/compartilhado", "/convites/aceitar", "/u1/notas/abc", "/nao/existe", "/api/tasks", "/api/csp-reports", "/api/csp-report/x"])("runs on %s", (url) => {
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
});

// A prefetch could later be shown as the page itself: it needs the policy too.
test("runs on a prefetched page", () => {
  expect(unstable_doesMiddlewareMatch({ config, url: "/u1", headers: { purpose: "prefetch", "next-router-prefetch": "1" } })).toBe(true);
});

// O proxy guarda o corpo inteiro do pedido (ate 10 MB) antes de a rota ler: a dos avisos, aberta a qualquer um, fica fora.
test.each(["/_next/static/chunks/a.js", "/api/csp-report"])("stays out of %s", (url) => {
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
});
