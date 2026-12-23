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
