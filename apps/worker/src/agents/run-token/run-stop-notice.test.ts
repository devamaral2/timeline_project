import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRunStopNotice } from "./run-stop-notice";

/** O aviso ao auth de que uma execucao parou (ADR 0087): o que faz o token dela deixar de ser aceito. */
const URL = "http://auth-internal:3700";
const stopped = { userId: "ana", runId: "run-1", resumable: false };

function setup(answers: (number | "network-error")[], options: { credentialFile?: string } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const warnings: string[] = [];
  const notify = createRunStopNotice({
    url: `${URL}/`,
    ...options,
    retryMs: 1,
    warn: (message) => warnings.push(message),
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const answer = answers.shift() ?? 204;
      if (answer === "network-error") throw new TypeError("fetch failed");
      return new Response(null, { status: answer });
    }) as typeof fetch,
  });
  return { notify, calls, warnings };
}

describe("o aviso de execucao parada", () => {
  it("vai a porta interna com a pessoa, a execucao e se ela volta, com a credencial do worker lida na hora", async () => {
    const directory = await mkdtemp(join(tmpdir(), "stop-notice-"));
    try {
      const credentialFile = join(directory, "token");
      await writeFile(credentialFile, "credencial\n");
      const { notify, calls, warnings } = setup([], { credentialFile });

      await notify(stopped);

      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(`${URL}/internal/run-tokens/revoke`);
      expect(calls[0]?.init).toMatchObject({ method: "POST", redirect: "error" });
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual(stopped);
      expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe("Bearer credencial");
      expect(warnings).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each([["network-error"], [503], [429]] as const)("repete numa falha passageira (%s)", async (failure) => {
    const { notify, calls, warnings } = setup([failure, failure]);

    await notify(stopped);

    expect(calls).toHaveLength(3);
    expect(warnings).toEqual([]);
  });

  it.each([
    ["o auth fora do ar", ["network-error", "network-error", "network-error"], 3],
    ["o auth recusando o worker", [401], 1],
  ] as const)("com %s desiste, avisa que o token vence sozinho e nao lanca", async (_, answers, attempts) => {
    const { notify, calls, warnings } = setup([...answers]);

    await expect(notify(stopped)).resolves.toBeUndefined();

    expect(calls).toHaveLength(attempts);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("run-1");
    expect(warnings[0]).toContain("vence sozinho em até 10 minutos");
    expect(warnings[0]).not.toContain("ana");
  });
});
