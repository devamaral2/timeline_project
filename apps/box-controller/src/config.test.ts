import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const base = { BOX_CONTROLLER_TOKEN: "t".repeat(40), AGENT_BOX_MASTER_SECRET: "m".repeat(40), AGENT_BOX_IMAGE: "braid-agent-box:abc" };

describe("a configuracao do controlador", () => {
  it("os padroes: porta 3810, namespace braid-boxes, imagem importada no k3s, 5Gi por usuario", () => {
    expect(readConfig(base)).toMatchObject({
      port: 3810,
      host: "127.0.0.1",
      box: { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never", storage: "5Gi", memoryLimit: "3Gi", cpuLimit: "2" },
    });
    expect(readConfig(base).kubernetes).toBeUndefined();
    expect(readConfig({ ...base, KUBERNETES_SERVICE_HOST: "10.43.0.1" }).kubernetes).toEqual({ host: "10.43.0.1", port: 443 });
  });

  it("o token, o segredo mestre e a imagem sao obrigatorios, e o erro nao mostra o valor", () => {
    expect(() => readConfig({ ...base, BOX_CONTROLLER_TOKEN: "curto" })).toThrow(/BOX_CONTROLLER_TOKEN/);
    expect(() => readConfig({ ...base, AGENT_BOX_MASTER_SECRET: "curto" })).toThrow(/AGENT_BOX_MASTER_SECRET/);
    expect(() => readConfig({ ...base, AGENT_BOX_MASTER_SECRET: "curto" })).not.toThrow(/curto/);
    expect(() => readConfig({ BOX_CONTROLLER_TOKEN: base.BOX_CONTROLLER_TOKEN, AGENT_BOX_MASTER_SECRET: base.AGENT_BOX_MASTER_SECRET })).toThrow(/AGENT_BOX_IMAGE/);
  });

  it("o namespace precisa ser um rotulo DNS", () => {
    expect(() => readConfig({ ...base, AGENT_BOX_NAMESPACE: "Braid_Boxes" })).toThrow(/AGENT_BOX_NAMESPACE/);
  });
});
