import { describe, expect, it } from "vitest";
import { assertLocalBind } from "./local-bind";

/** A API e o MCP confiam na identidade que o auth manda (#470): fora do cluster eles so escutam na propria maquina. */
describe("assertLocalBind", () => {
  it.each(["127.0.0.1", "127.0.1.1", "::1", "localhost"])("aceita %s fora do cluster", (host) => {
    expect(() => assertLocalBind("API_HOST", host, {})).not.toThrow();
  });

  it.each(["0.0.0.0", "::", "192.168.0.10", "127.example.test", "maquina.local"])("recusa %s fora do cluster, dizendo a variavel", (host) => {
    expect(() => assertLocalBind("MCP_HOST", host, {})).toThrow(/MCP_HOST/);
  });

  it("no cluster quem limita quem chega e a regra de rede, e o bind e livre", () => {
    expect(() => assertLocalBind("API_HOST", "0.0.0.0", { KUBERNETES_SERVICE_HOST: "10.43.0.1" })).not.toThrow();
  });

  it("um ambiente que so diz ser de producao continua fora do cluster", () => {
    expect(() => assertLocalBind("API_HOST", "0.0.0.0", { NODE_ENV: "production" })).toThrow(/API_HOST/);
  });
});
