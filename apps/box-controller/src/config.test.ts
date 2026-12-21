import { describe, expect, it } from "vitest";
import { readConfig } from "./config";

const base = { BOX_CONTROLLER_TOKEN: "t".repeat(40), AGENT_BOX_MASTER_SECRET: "m".repeat(40), AGENT_BOX_IMAGE: "braid-agent-box:abc" };

describe("a configuracao do controlador", () => {
  it("os padroes: porta 3810, namespace braid-boxes, imagem importada no k3s, 1 CPU, 2 GiB e 5 GiB de disco por pessoa", () => {
    expect(readConfig(base)).toMatchObject({
      port: 3810,
      host: "127.0.0.1",
      box: { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never", storage: "5Gi", memoryLimit: "2Gi", cpuLimit: "1" },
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

  it.each([
    ["AGENT_BOX_MEMORY_LIMIT", "256Mi"],
    ["AGENT_BOX_MEMORY_LIMIT", "0Gi"],
    ["AGENT_BOX_MEMORY_LIMIT", "2GB"],
    ["AGENT_BOX_CPU_LIMIT", "0"],
    ["AGENT_BOX_CPU_LIMIT", "50m"],
    ["AGENT_BOX_CPU_LIMIT", "um"],
    ["AGENT_BOX_STORAGE", "0Gi"],
    ["AGENT_BOX_STORAGE", "muito"],
  ])("um limite invalido impede a subida e diz o nome da variavel (%s=%s)", (variable, value) => {
    expect(() => readConfig({ ...base, [variable]: value })).toThrow(variable);
  });

  it("aceita os limites que o cluster aceita", () => {
    expect(readConfig({ ...base, AGENT_BOX_MEMORY_LIMIT: "512Mi", AGENT_BOX_CPU_LIMIT: "500m", AGENT_BOX_STORAGE: "20Gi" }).box).toMatchObject({
      memoryLimit: "512Mi",
      cpuLimit: "500m",
      storage: "20Gi",
    });
  });

  it("a revisao muda com a imagem ou com um limite, e nao com o que nao chega ao computador", () => {
    const revision = (extra: Record<string, string> = {}) => readConfig({ ...base, ...extra }).revision;

    expect(revision()).toBe(revision({ BOX_CONTROLLER_PORT: "4000", BOX_CONTROLLER_TOKEN: "u".repeat(40) }));
    expect(revision({ AGENT_BOX_IMAGE: "braid-agent-box:def" })).not.toBe(revision());
    expect(revision({ AGENT_BOX_MEMORY_LIMIT: "4Gi" })).not.toBe(revision());
  });

  it("o namespace precisa ser um rotulo DNS", () => {
    expect(() => readConfig({ ...base, AGENT_BOX_NAMESPACE: "Braid_Boxes" })).toThrow(/AGENT_BOX_NAMESPACE/);
  });
});
