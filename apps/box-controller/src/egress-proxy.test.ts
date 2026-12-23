import { connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { type EgressProxy, readEgressConfig, startEgressProxy } from "./egress-proxy";

const proxies: EgressProxy[] = [];
afterEach(async () => {
  for (const proxy of proxies.splice(0)) await proxy.close();
});

function statusOf(port: number, authority: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    let text = "";
    socket.on("error", reject);
    socket.on("data", (data) => (text += data.toString()));
    socket.on("end", () => resolve(text));
    socket.on("connect", () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
  });
}

describe("o proxy de saida dos boxes (ADR 0084)", () => {
  it("atende na porta configurada, recusa o nome de fora dizendo onde a lista muda, e registra", async () => {
    const log: string[] = [];
    const proxy = await startEgressProxy(readEgressConfig({ EGRESS_ALLOWED_HOSTS: "registry.npmjs.org .githubusercontent.com", EGRESS_PROXY_PORT: "0" }), (message) => log.push(message));
    proxies.push(proxy);

    const answer = await statusOf(proxy.port, "fora.example:443");

    expect(answer).toMatch(/^HTTP\/1\.1 403 Fora da lista: fora\.example/);
    expect(answer).toContain("EGRESS_ALLOWED_HOSTS em ops/production/box-controller.yaml");
    expect(log).toEqual([expect.stringContaining("recusado fora.example:443")]);
  });

  it.each([
    [{}, "EGRESS_ALLOWED_HOSTS"],
    [{ EGRESS_ALLOWED_HOSTS: "*" }, "EGRESS_ALLOWED_HOSTS"],
    [{ EGRESS_ALLOWED_HOSTS: "github.com", EGRESS_PROXY_PORT: "x" }, "EGRESS_PROXY_PORT"],
  ])("com %j nao sobe, e diz a variavel", (env, variable) => {
    expect(() => readEgressConfig(env)).toThrow(variable);
  });
});
