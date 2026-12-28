import { mkdtemp, rm } from "node:fs/promises";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { ScreenControl } from "../../apps/agent-box/src/screen/control";
import { type Color, type FakeVnc, startFakeVnc } from "../../apps/agent-box/src/screen/testing";
import { type AgentBox, createAgentBox } from "../../apps/agent-box/src/server";
import { createAuthPublicKeys, jwksFetcher } from "../../packages/runtime/src/auth-run-token";
import { blockExternalBrowserRequests } from "./browser-network";
import type { E2eUser } from "./create-file-user";
import { signInThroughScreen } from "./login-screen";
import { signedInTest } from "./signed-in-test";
import { fromApp, sessionChange, webUrl } from "./web-url";

/**
 * A tela do computador pelo caminho inteiro (app → auth → API → box, ADR 0065), com duas pessoas e dois boxes de verdade. So o
 * x11vnc e de mentira: cada box pinta a tela de uma cor. O roteador faz o papel do DNS dos boxes: leva cada pedido da API ao box
 * da pessoa da credencial, e cada box a confere com as chaves publicas do auth.
 */
const { test } = signedInTest(__filename);
test.describe.configure({ mode: "serial" });

const RED: Color = [200, 30, 30];
const BLUE: Color = [30, 30, 200];
const GREEN: Color = [30, 160, 60];
const SCREEN_PATH = "/api/computer/screen";

interface PersonBox {
  service: AgentBox;
  port: number;
  dir: string;
  socket: string;
  vnc: FakeVnc;
}

const boxes = new Map<string, PersonBox>();
/** As pessoas cujo box recebeu um pedido de tela, na ordem. */
const opened: string[] = [];
let router: Server | undefined;

function userOf(request: IncomingMessage): string {
  const payload = request.headers.authorization?.split(".")[1] ?? "";
  try {
    return String((JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: unknown }).sub ?? "");
  } catch {
    return "";
  }
}

async function startRouter(): Promise<Server> {
  const forward = (request: IncomingMessage) => {
    const target = boxes.get(userOf(request));
    return target ? httpRequest({ host: "127.0.0.1", port: target.port, path: request.url, method: request.method, headers: request.headers }) : undefined;
  };
  const server = createServer((request, response) => {
    const upstream = forward(request);
    if (!upstream) return void response.writeHead(503).end();
    upstream.once("response", (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    upstream.once("error", () => response.destroy());
    upstream.end();
  });
  server.on("upgrade", (request, socket) => {
    socket.on("error", () => socket.destroy());
    socket.on("end", () => socket.destroy());
    const upstream = forward(request);
    if (!upstream) return void socket.destroy();
    opened.push(userOf(request));
    upstream.once("upgrade", (answer, boxSocket, head) => {
      const headers = Object.entries(answer.headers).map(([name, value]) => `${name}: ${String(value)}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) socket.write(head);
      boxSocket.on("error", () => socket.destroy());
      boxSocket.once("close", () => socket.destroy());
      socket.once("close", () => boxSocket.destroy());
      boxSocket.pipe(socket).pipe(boxSocket);
    });
    upstream.once("response", () => socket.destroy());
    upstream.once("error", () => socket.destroy());
    upstream.end();
  });
  await new Promise<void>((resolve) => server.listen(Number(process.env.E2E_SCREEN_BOX_PORT), "127.0.0.1", resolve));
  return server;
}

async function startBox(user: E2eUser, color: Color): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "e2e-tela-"));
  const socket = join(dir, "vnc.sock");
  const vnc = await startFakeVnc(socket, color);
  const service = createAgentBox({
    ownerUserId: user.id,
    authKeys: createAuthPublicKeys({ fetchJwks: jwksFetcher(`${process.env.E2E_AUTH_URL}/.well-known/jwks.json`) }),
    viewer: { vncSocket: socket, status: () => "ready", control: new ScreenControl({ graceMs: 60_000 }) },
  });
  boxes.set(user.id, { service, port: await service.listen(), dir, socket, vnc });
}

test.beforeEach(async ({ owner, other }) => {
  if (router) return;
  await startBox(owner, RED);
  await startBox(other, BLUE);
  router = await startRouter();
});

test.afterAll(async () => {
  router?.closeAllConnections();
  router?.close();
  for (const box of boxes.values()) {
    await box.service.close();
    await box.vnc.close();
    await rm(box.dir, { recursive: true, force: true });
  }
  boxes.clear();
  router = undefined;
});

const status = (page: Page) => page.getByRole("region", { name: "Tela do computador" }).getByRole("status");

/** A cor de um ponto da tela que o noVNC desenhou. */
const color = (page: Page) =>
  page
    .getByTestId("tela-do-computador")
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext("2d")!.getImageData(5, 5, 1, 1).data.slice(0, 3)].join(","));

const address = (port: Color) => port.join(",");

/** Um WebSocket cru, como um pedido montado a mao: "aberta" se chega alguma coisa do box. */
const tryScreen = (page: Page, protocols: string[], query = "") =>
  page.evaluate(
    ({ protocols, path }) =>
      new Promise<string>((resolve) => {
        const socket = new WebSocket(`ws://${location.host}${path}`, protocols);
        socket.onmessage = () => {
          resolve("aberta");
          socket.close();
        };
        socket.onclose = () => resolve("recusada");
      }),
    { protocols, path: `${SCREEN_PATH}${query}` },
  );

async function ticketFor(page: Page, query = "", body: Record<string, string> = {}): Promise<string> {
  const response = await page.request.post(webUrl(`/api/computer/screen-ticket${query}`), { headers: fromApp(), data: body });
  expect(response.status()).toBe(201);
  return `bilhete.${((await response.json()) as { ticket: string }).ticket}`;
}

test("a pessoa abre a propria tela pelas Configuracoes, acompanha o que muda, so ve, e a pagina reconecta sozinha", async ({ page, owner }) => {
  // Com `BRAID_E2E_WEB=dev`, o primeiro acesso compila a rota.
  test.setTimeout(120_000);
  // O `connect-src` de producao, aqui valendo de verdade (o de desenvolvimento libera qualquer WebSocket e so avisa).
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as { violations: string[] }).violations = violations;
    document.addEventListener("securitypolicyviolation", (violation) => {
      if (violation.effectiveDirective === "connect-src") violations.push(violation.blockedURI);
    });
    document.addEventListener("DOMContentLoaded", () => {
      const policy = document.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "connect-src 'self'";
      document.head.appendChild(policy);
    });
  });
  await page.goto(webUrl(`/${owner.id}`));
  await page.getByRole("button", { name: "Buscar e criar" }).click();
  await page.getByRole("group", { name: "Criar, pesquisar e ajustar" }).getByRole("button", { name: "Configurações" }).click();
  await page.getByRole("link", { name: /Computador/ }).click();

  await expect(status(page)).toContainText("Ao vivo");
  await expect.poll(() => color(page)).toBe(address(RED));
  const box = boxes.get(owner.id)!;
  box.vnc.paint(GREEN);
  await expect.poll(() => color(page)).toBe(address(GREEN));

  const before = box.vnc.received().length;
  const canvas = page.getByTestId("tela-do-computador").locator("canvas");
  await canvas.click();
  await canvas.press("a");
  await page.waitForTimeout(500);
  // O noVNC pede o proximo quadro (tipo 3, 10 bytes) quando termina de desenhar, e isso pode chegar aqui. Tecla e ponteiro nao.
  const sent = box.vnc.received().subarray(before);
  const types = Array.from({ length: Math.ceil(sent.length / 10) }, (_, index) => sent[index * 10]);
  expect(types.filter((type) => type !== 3)).toEqual([]);
  expect(sent.length % 10).toBe(0);

  // A conexao cai (o VNC reinicia): a pagina avisa e volta sozinha, com um bilhete novo.
  await box.vnc.close();
  await expect(status(page)).toContainText("caiu");
  box.vnc = await startFakeVnc(box.socket, RED);
  await expect(status(page)).toContainText("Ao vivo", { timeout: 20_000 });
  await expect.poll(() => color(page)).toBe(address(RED));
  expect(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)).toEqual([]);
});

test("duas pessoas, dois boxes: cada uma so ve a sua, e nenhuma variacao do pedido abre a da outra", async ({ page, otherPage, owner, other, browser }) => {
  await otherPage.goto(webUrl(`/${other.id}/computador`));
  await expect.poll(() => color(otherPage)).toBe(address(BLUE));
  // O endereco com o id da outra pessoa mostra a tela de quem esta na sessao.
  await page.goto(webUrl(`/${other.id}/computador`));
  await expect(status(page)).toContainText("Ao vivo");
  await expect.poll(() => color(page)).toBe(address(RED));

  // O pedido de bilhete "da outra" vale para quem pediu.
  opened.length = 0;
  const forged = await ticketFor(otherPage, `?userId=${owner.id}&computerId=${owner.id}`, { userId: owner.id });
  expect(await tryScreen(otherPage, ["binary", forged], `?userId=${owner.id}`)).toBe("aberta");
  expect(opened).toEqual([other.id]);

  // O bilhete de outra pessoa, o usado, o inventado e o pedido sem bilhete caem.
  expect(await tryScreen(otherPage, ["binary", await ticketFor(page)])).toBe("recusada");
  const mine = await ticketFor(page);
  expect(await tryScreen(page, ["binary", mine])).toBe("aberta");
  expect(await tryScreen(page, ["binary", mine])).toBe("recusada");
  expect(await tryScreen(page, ["binary", "bilhete.inventado.aqui"])).toBe("recusada");
  expect(await tryScreen(page, ["binary"])).toBe("recusada");

  // Sem sessao: nem bilhete, nem tela com o bilhete levado para outro navegador.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const visitor = await context.newPage();
  await blockExternalBrowserRequests(visitor);
  await visitor.goto(webUrl("/login"));
  expect((await visitor.request.post(webUrl("/api/computer/screen-ticket"), { headers: fromApp(), data: {} })).status()).toBe(401);
  expect(await tryScreen(visitor, ["binary", await ticketFor(page)])).toBe("recusada");
  await context.close();
});

/** O `KeyEvent` do RFB com a tecla apertada: tipo 4, `down`, dois zeros e o keysym. */
const keyDown = (key: string) => Buffer.from([4, 1, 0, 0, 0, 0, 0, key.charCodeAt(0)]);
const reached = (user: E2eUser, key: string) => boxes.get(user.id)!.vnc.received().includes(keyDown(key));

test("a pessoa assume o controle e devolve: so entao o teclado chega ao computador, e outra aba toma o controle da primeira", async ({ page, context, owner }) => {
  await page.goto(webUrl(`/${owner.id}/computador`));
  await expect(status(page)).toContainText("toque em Assumir");
  const canvas = page.getByTestId("tela-do-computador").locator("canvas");
  await canvas.click();
  await canvas.press("a");

  await page.getByRole("button", { name: "Assumir o controle" }).click();
  await expect(status(page)).toContainText("Você está no controle");
  await canvas.click();
  await page.keyboard.press("b");
  await expect.poll(() => reached(owner, "b")).toBe(true);
  expect(reached(owner, "a")).toBe(false);

  const second = await context.newPage();
  await blockExternalBrowserRequests(second);
  await second.goto(webUrl(`/${owner.id}/computador`));
  await second.getByRole("button", { name: "Assumir o controle" }).click();
  await expect(status(second)).toContainText("Você está no controle");
  await expect(status(page)).toContainText("Outra aba assumiu o controle");
  await canvas.click();
  await canvas.press("c");

  await second.getByRole("button", { name: "Devolver ao agente" }).click();
  await expect(status(second)).toContainText("toque em Assumir");
  const secondCanvas = second.getByTestId("tela-do-computador").locator("canvas");
  await secondCanvas.click();
  await secondCanvas.press("d");
  await second.waitForTimeout(500);
  expect(reached(owner, "c")).toBe(false);
  expect(reached(owner, "d")).toBe(false);
  await second.close();
});

test("sair da conta fecha a tela que estava aberta", async ({ browser, owner }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await blockExternalBrowserRequests(page);
  await signInThroughScreen(page, owner);
  const ticket = await ticketFor(page);
  await page.evaluate(
    ({ ticket, path }) =>
      new Promise<void>((resolve) => {
        const state = window as unknown as { screenClosed: boolean };
        state.screenClosed = false;
        const socket = new WebSocket(`ws://${location.host}${path}`, ["binary", ticket]);
        socket.onmessage = () => resolve();
        socket.onclose = () => {
          state.screenClosed = true;
        };
      }),
    { ticket, path: SCREEN_PATH },
  );
  expect(await page.evaluate(() => (window as unknown as { screenClosed: boolean }).screenClosed)).toBe(false);

  expect((await page.request.post(webUrl("/api/session/logout"), sessionChange())).ok()).toBe(true);

  await expect.poll(() => page.evaluate(() => (window as unknown as { screenClosed: boolean }).screenClosed)).toBe(true);
  await context.close();
});
