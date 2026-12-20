import { userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import { applyPath, KubernetesApplier, type KubeTransport } from "./kubernetes";
import { UserBoxProvisioner } from "./provisioner";

const MASTER = "m".repeat(40);
const spec = { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never" as const, storage: "5Gi", memoryLimit: "3Gi", cpuLimit: "2" };

function recordingTransport(status = 200, body = "{}") {
  const calls: Parameters<KubeTransport>[0][] = [];
  const transport: KubeTransport = async (input) => {
    calls.push(input);
    return { status, body };
  };
  return { calls, transport };
}

describe("o provisionamento do box de um usuario", () => {
  it("aplica os quatro objetos por server-side apply, so no namespace dos boxes, e devolve o endereco do box", async () => {
    const { calls, transport } = recordingTransport();
    const provisioner = new UserBoxProvisioner({ kube: new KubernetesApplier(transport), masterSecret: MASTER, spec });

    const box = await provisioner.ensure("user-a");

    const name = userBoxId("user-a");
    expect(box).toEqual({ boxId: name, url: `http://${name}.braid-boxes.svc.cluster.local:3800`, state: "running" });
    expect(calls.map((call) => `${call.method} ${call.path.split("?")[0]}`)).toEqual([
      `PATCH /api/v1/namespaces/braid-boxes/secrets/${name}`,
      `PATCH /api/v1/namespaces/braid-boxes/persistentvolumeclaims/${name}-workspace`,
      `PATCH /apis/apps/v1/namespaces/braid-boxes/deployments/${name}`,
      `PATCH /api/v1/namespaces/braid-boxes/services/${name}`,
    ]);
    for (const call of calls) {
      expect(call.headers["content-type"]).toBe("application/apply-patch+yaml");
      expect(call.path).toContain("fieldManager=braid-box-controller");
    }
  });

  it("pedir de novo reaplica exatamente os mesmos objetos (idempotente): nao cria outro box", async () => {
    const { calls, transport } = recordingTransport();
    const provisioner = new UserBoxProvisioner({ kube: new KubernetesApplier(transport), masterSecret: MASTER, spec });

    await provisioner.ensure("user-a");
    const first = calls.splice(0);
    await provisioner.ensure("user-a");

    expect(calls).toEqual(first);
  });

  it("um erro do Kubernetes sobe com o status e o motivo, nunca com o corpo (que poderia trazer o segredo)", async () => {
    const { transport } = recordingTransport(403, JSON.stringify({ reason: "Forbidden", message: "segredo-no-corpo" }));
    const provisioner = new UserBoxProvisioner({ kube: new KubernetesApplier(transport), masterSecret: MASTER, spec });

    const failure = provisioner.ensure("user-a");
    await expect(failure).rejects.toThrow(/403 \(Forbidden\)/);
    await expect(provisioner.ensure("user-a")).rejects.not.toThrow(/segredo-no-corpo/);
  });

  it("o cliente so aplica os tipos que o box usa", () => {
    expect(() => applyPath({ apiVersion: "rbac.authorization.k8s.io/v1", kind: "Role", metadata: { name: "x", namespace: "braid-boxes" } })).toThrow(/nao cria/);
  });
});
