import { createHash } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedPerson, signIn, type Person } from "../../testing/access-key-fixtures";
import { createTestApp, type TestApp } from "../../testing/create-test-app";
import { FakeBoxController } from "../../testing/fake-box-controller";

/** O apps/box-controller de mentira por HTTP, sobre o mesmo contrato. */
async function startController() {
  const fake = new FakeBoxController();
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      void (async () => {
        if (incoming.url === "/health") return response.end(JSON.stringify({ revision: fake.currentRevision }));
        const operation = (incoming.url ?? "").split("/").pop() as "ensure" | "wake" | "pause" | "delete";
        const { userId } = JSON.parse(Buffer.concat(chunks).toString()) as { userId: string };
        try {
          response.end(JSON.stringify((await fake[operation](userId)) ?? {}));
        } catch {
          response.writeHead(502).end();
        }
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { fake, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** A API de mentira: aceita o WebSocket da tela. */
async function startScreenApi() {
  const sockets = new Set<Duplex>();
  const server = createServer((_incoming, response) => response.end("ok"));
  server.on("upgrade", (incoming, socket: Duplex) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("end", () => socket.destroy());
    const accept = createHash("sha1").update(`${incoming.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const json = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("ligar o computador pelo auth", () => {
  let controller: Awaited<ReturnType<typeof startController>>;
  let api: Awaited<ReturnType<typeof startScreenApi>>;
  let app: TestApp;
  let ana: Person;

  beforeEach(async () => {
    controller = await startController();
    api = await startScreenApi();
    app = await createTestApp(
      { API_SERVICE_URL: api.url, BOX_CONTROLLER_URL: controller.url, BOX_CONTROLLER_TOKEN: "x".repeat(32) },
      { ensureSigningKey: true, internalPort: 0, screenRecheckMs: 20 },
    );
    ana = await signIn(app, await seedPerson(app.core.database, "ana"));
  });

  afterEach(async () => {
    await app.close();
    await api.close();
    await controller.close();
  });

  const bearer = () => ({ authorization: `Bearer ${ana.accessToken}` });
  const uses = async () => (await app.core.database.query<{ use_id: string; kind: string }>("SELECT use_id, kind FROM user_computer_leases ORDER BY use_id")).rows;

  it("a porta interna acorda, responde o endereco e encerra o uso", async () => {
    const ask = () => json(`${app.internalUrl}/internal/computers/uses`, { userId: ana.id, useId: "run-1" }).then((response) => response.json() as Promise<Record<string, unknown>>);

    await ask();
    await vi.waitFor(async () => expect(await ask()).toEqual({ state: "running", awake: 1, max: 3, address: `http://box-of-${ana.id}` }));
    expect(await uses()).toEqual([{ use_id: "run-1", kind: "run" }]);

    const released = await json(`${app.internalUrl}/internal/computers/uses/release`, { userId: ana.id, useId: "run-1" });
    expect(released.status).toBe(204);
    expect(controller.fake.on).toEqual([ana.id]);
  });

  it("a rota interna nao responde pelo endereco publico, com ou sem sessao", async () => {
    for (const path of ["/internal/computers/uses", "/internal/computers/uses/release"]) {
      for (const headers of [{}, bearer(), { "x-auth-gateway-key": "test-internal-service-key-32-bytes" }] as Record<string, string>[]) {
        const response = await json(`${app.url}${path}`, { userId: ana.id, useId: "run-1" }, headers);
        expect([401, 403, 404], `${path} ${Object.keys(headers)}`).toContain(response.status);
      }
    }
    expect(await uses()).toEqual([]);
    expect(controller.fake.asked.filter((call) => call.startsWith("wake:"))).toEqual([]);
  });

  it("a sessao liga o proprio computador e nao recebe o endereco; o corpo nao escolhe outra pessoa", async () => {
    const wake = () => json(`${app.url}/api/computer/wake`, {}, bearer());

    expect((await json(`${app.url}/api/computer/wake`, {})).status).toBe(401);
    expect((await json(`${app.url}/api/computer/wake`, { userId: "outra" }, bearer())).status).toBe(400);
    expect((await wake()).status).toBe(200);
    await vi.waitFor(async () => expect(await (await wake()).json()).toEqual({ state: "running", awake: 1, max: 3 }));
    expect((await uses()).map((use) => use.kind)).toEqual(["screen"]);
  });

  it("uma tela aberta registra o uso mesmo sem a pagina pedir", async () => {
    const issued = await fetch(`${app.url}/api/computer/screen-ticket`, { method: "POST", headers: bearer() });
    const { ticket } = (await issued.json()) as { ticket: string };
    const socket = await new Promise<Duplex>((resolve, reject) => {
      const call = httpRequest(`${app.url}/api/computer/screen`, {
        headers: {
          connection: "Upgrade",
          upgrade: "websocket",
          "sec-websocket-version": "13",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-protocol": `binary, bilhete.${ticket}`,
          cookie: (issued.headers.get("set-cookie") ?? "").split(";")[0] ?? "",
        },
      });
      call.once("upgrade", (_response, upgraded) => resolve(upgraded));
      call.once("response", (response) => reject(new Error(`recusado: ${response.statusCode}`)));
      call.once("error", reject);
      call.end();
    });

    await vi.waitFor(async () => expect((await uses()).map((use) => use.kind)).toEqual(["screen"]));
    socket.destroy();
  });
});

describe("sem o box-controller", () => {
  it("a sessao recebe `unmanaged` e a porta interna tambem", async () => {
    const app = await createTestApp({}, { ensureSigningKey: true, internalPort: 0 });
    try {
      const ana = await signIn(app, await seedPerson(app.core.database, "ana"));
      const session = await json(`${app.url}/api/computer/wake`, { retry: true }, { authorization: `Bearer ${ana.accessToken}` });
      expect(await session.json()).toEqual({ state: "unmanaged" });
      const internal = await json(`${app.internalUrl}/internal/computers/uses`, { userId: ana.id, useId: "run-1" });
      expect(await internal.json()).toEqual({ state: "unmanaged" });
    } finally {
      await app.close();
    }
  });
});
