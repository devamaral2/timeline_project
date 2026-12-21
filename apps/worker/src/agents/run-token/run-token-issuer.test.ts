import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRunTokenIssuer, RunTokenIssuerError, RunTokenRefusedError, RunTokenUnavailableError } from "./run-token-issuer";

const request = { userId: "pessoa-1", runId: "run-1", projectId: null, role: "researcher", destination: "app-mcp" } as const;

/** O relogio e os timers do cliente, movidos a mao. */
function fakeTime() {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers = timers.filter((other) => other !== timer);
      };
    },
    pending: () => timers.length,
    settle,
    async advance(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((timer) => timer !== next);
        now = next.at;
        next.run();
        await settle();
      }
      now = end;
      await settle();
    },
    /** O relogio pula sem os timers dispararem: o computador que dormiu. */
    jump(ms: number) {
      now += ms;
    },
  };
}

type Answer = { status: number; body: unknown } | "network-error";

/** Um auth de mentira: responde o que o teste enfileirar e, depois, um token novo por pedido. */
function fakeAuth() {
  const queue: Answer[] = [];
  const bodies: unknown[] = [];
  const authorizations: (string | undefined)[] = [];
  let issued = 0;
  let down = false;
  return {
    queue,
    bodies,
    authorizations,
    setDown(value: boolean) {
      down = value;
    },
    fetch: (async (url: string, init: RequestInit) => {
      expect(url).toBe("http://auth.interno/internal/run-tokens");
      bodies.push(JSON.parse(String(init.body)));
      authorizations.push(new Headers(init.headers).get("authorization") ?? undefined);
      const answer = down ? "network-error" : (queue.shift() ?? { status: 200, body: { token: `token-${++issued}`, expiresIn: 600 } });
      if (answer === "network-error") throw new TypeError("fetch failed");
      return new Response(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body), { status: answer.status });
    }) as typeof fetch,
  };
}

function setup() {
  const time = fakeTime();
  const auth = fakeAuth();
  const issuer = createRunTokenIssuer({
    url: "http://auth.interno/",
    fetch: auth.fetch,
    now: time.now,
    setTimer: time.setTimer,
    waitMs: 20_000,
  });
  return { time, auth, issuer };
}

describe("cliente do token por execucao", () => {
  it("pede ao abrir, devolve o mesmo enquanto vale e renova antes do fim", async () => {
    const { time, auth, issuer } = setup();
    const lease = issuer.lease(request);

    await expect(lease.token()).resolves.toBe("token-1");
    await time.advance(399_000);
    await expect(lease.token()).resolves.toBe("token-1");
    await time.advance(1_000);
    await expect(lease.token()).resolves.toBe("token-2");
    await time.advance(400_000);
    await expect(lease.token()).resolves.toBe("token-3");
    expect(auth.bodies).toEqual([request, request, request]);
    lease.close();
  });

  it.each(["close", "signal"])("para de renovar quando a execucao acaba (%s)", async (how) => {
    const { time, auth, issuer } = setup();
    const run = new AbortController();
    const lease = issuer.lease(request, { signal: run.signal });
    await lease.token();

    if (how === "close") lease.close();
    else run.abort();
    await time.advance(3_600_000);

    expect(auth.bodies).toHaveLength(1);
    expect(time.pending()).toBe(0);
    await expect(lease.token()).rejects.toThrow("encerrado");
  });

  it("le a credencial de servico do arquivo a cada pedido, entao a renovacao do cluster vale sem reiniciar o worker (ADR 0069)", async () => {
    const directory = mkdtempSync(join(tmpdir(), "worker-credential-"));
    try {
      const file = join(directory, "token");
      writeFileSync(file, "credencial-1\n");
      const time = fakeTime();
      const auth = fakeAuth();
      const issuer = createRunTokenIssuer({
        url: "http://auth.interno/",
        credentialFile: file,
        fetch: auth.fetch,
        now: time.now,
        setTimer: time.setTimer,
        waitMs: 20_000,
      });
      const lease = issuer.lease(request);

      await expect(lease.token()).resolves.toBe("token-1");
      expect(auth.authorizations).toEqual(["Bearer credencial-1"]);

      // O kubelet troca o arquivo projetado: o proximo pedido ja le a credencial nova.
      writeFileSync(file, "credencial-2\n");
      await time.advance(399_000);
      await time.advance(1_000);
      await expect.poll(() => auth.authorizations.length, { timeout: 2_000 }).toBe(2);
      await expect(lease.token()).resolves.toBe("token-2");
      expect(auth.authorizations).toEqual(["Bearer credencial-1", "Bearer credencial-2"]);
      lease.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each<Answer>([
    "network-error",
    { status: 503, body: { code: "service_unavailable" } },
    { status: 429, body: {} },
    { status: 200, body: "isto nao e json" },
  ])("tenta de novo uma falha passageira sem derrubar a execucao: %o", async (failure) => {
    const { time, auth, issuer } = setup();
    auth.queue.push(failure, failure);
    const lease = issuer.lease(request);
    const token = lease.token();

    await time.advance(1_000);

    await expect(token).resolves.toBe("token-1");
    expect(auth.bodies).toHaveLength(3);
    expect(lease.refused.aborted).toBe(false);
    lease.close();
  });

  it("uma queda do auth atrasa a chamada; passada a espera ela falha como passageira, e a seguinte funciona quando ele volta", async () => {
    const { time, auth, issuer } = setup();
    const lease = issuer.lease(request);
    await lease.token();
    auth.setDown(true);
    await time.advance(400_000);
    // A renovacao falha, mas o token atual segue valendo ate perto do fim.
    await expect(lease.token()).resolves.toBe("token-1");

    await time.advance(170_000);
    const late = expect(lease.token()).rejects.toBeInstanceOf(RunTokenUnavailableError);
    await time.advance(20_000);
    await late;

    auth.setDown(false);
    await time.advance(5_000);
    await expect(lease.token()).resolves.toBe("token-2");
    lease.close();
  });

  it("pede ja quando o relogio passou do prazo sem o timer disparar", async () => {
    const { time, issuer } = setup();
    const lease = issuer.lease(request);
    await lease.token();

    time.jump(3_600_000);

    await expect(lease.token()).resolves.toBe("token-2");
    lease.close();
  });

  it("a pessoa recusada e um motivo proprio: aborta o sinal e nao tenta de novo, nem com o token antigo ainda no prazo", async () => {
    const { time, auth, issuer } = setup();
    const lease = issuer.lease(request);
    await lease.token();
    auth.queue.push({ status: 403, body: { code: "user_inactive" } });

    await time.advance(400_000);

    expect(lease.refused.aborted).toBe(true);
    expect(lease.refused.reason).toBeInstanceOf(RunTokenRefusedError);
    await expect(lease.token()).rejects.toMatchObject({ reason: "user_inactive" });
    await time.advance(3_600_000);
    expect(auth.bodies).toHaveLength(2);
  });

  it("outra recusa do pedido nao se repete e nao e a da pessoa", async () => {
    const { time, auth, issuer } = setup();
    auth.queue.push({ status: 404, body: { code: "not_found" } });
    const lease = issuer.lease(request);

    await expect(lease.token()).rejects.toBeInstanceOf(RunTokenIssuerError);
    await time.advance(3_600_000);
    expect(auth.bodies).toHaveLength(1);
    expect(lease.refused.aborted).toBe(false);
  });

  it("nenhum erro carrega o token nem o corpo da resposta", async () => {
    const { time, auth, issuer } = setup();
    auth.queue.push({ status: 500, body: '{"token":"segredo-da-resposta"' });
    auth.setDown(false);
    const lease = issuer.lease(request);
    const failed = issuer.lease(request);
    auth.queue.push({ status: 400, body: { token: "segredo-da-resposta" } });
    await time.advance(1_000);

    const errors = await Promise.all([lease.token().catch((error: unknown) => error), failed.token().catch((error: unknown) => error)]);
    const printed = errors.map((error) => `${String(error)} ${JSON.stringify(error)} ${error instanceof Error ? String(error.stack) : ""}`).join();
    expect(printed).not.toContain("segredo-da-resposta");
    expect(JSON.stringify(lease)).not.toContain("token-");
    lease.close();
    failed.close();
  });
});
