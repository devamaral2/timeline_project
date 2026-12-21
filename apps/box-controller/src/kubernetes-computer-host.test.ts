import { userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import type { BoxSpec } from "./config";
import { applyPath, KubernetesClient } from "./kubernetes";
import { KubernetesComputerHost, type KubernetesComputerHostOptions } from "./kubernetes-computer-host";
import { fakeKubernetes } from "./testing/fake-kubernetes";

const MASTER = "m".repeat(40);
const spec: BoxSpec = { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never", storage: "5Gi", memoryLimit: "2Gi", cpuLimit: "1" };
const name = userBoxId("user-a");
const paths = {
  secret: `/api/v1/namespaces/braid-boxes/secrets/${name}`,
  claim: `/api/v1/namespaces/braid-boxes/persistentvolumeclaims/${name}-workspace`,
  deployment: `/apis/apps/v1/namespaces/braid-boxes/deployments/${name}`,
  service: `/api/v1/namespaces/braid-boxes/services/${name}`,
};

function place(options: Partial<KubernetesComputerHostOptions> = {}) {
  const kube = fakeKubernetes();
  const host = new KubernetesComputerHost({ kube: new KubernetesClient(kube.transport), masterSecret: MASTER, spec, pollMs: 1, ...options });
  const writes = () => kube.calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path.split("?")[0]}`);
  return { kube, host, writes };
}

describe("o computador de uma pessoa no Kubernetes (ADR 0057 e 0064)", () => {
  it("aplica os quatro objetos por server-side apply, so no namespace dos boxes, e o endereco e o do Service", async () => {
    const { kube, host, writes } = place();

    const computer = await host.ensure("user-a");

    expect(computer.address).toBe(`http://${name}.braid-boxes.svc.cluster.local:3800`);
    expect(writes()).toEqual([`PATCH ${paths.secret}`, `PATCH ${paths.claim}`, `PATCH ${paths.deployment}`, `PATCH ${paths.service}`]);
    for (const call of kube.calls.filter((entry) => entry.method === "PATCH")) {
      expect(call.headers["content-type"]).toBe("application/apply-patch+yaml");
      expect(call.path).toContain("fieldManager=braid-box-controller&force=true");
    }
  });

  it("garantir de novo reaplica exatamente os mesmos objetos (idempotente): nao cria outro computador", async () => {
    const { kube, host } = place();

    await host.ensure("user-a");
    const first = [...kube.objects.entries()];
    await host.ensure("user-a");

    expect([...kube.objects.entries()]).toEqual(first);
  });

  it("uma imagem nova chega a quem dorme e a quem esta ligado sem mudar isso nem o volume", async () => {
    const { kube, host } = place();
    await host.ensure("user-a");
    await host.wake("user-b");
    const newer = new KubernetesComputerHost({ kube: new KubernetesClient(kube.transport), masterSecret: MASTER, spec: { ...spec, image: "braid-agent-box:def" }, pollMs: 1 });
    const claims = () => [...kube.objects.values()].filter((object) => object.kind === "PersistentVolumeClaim").map((object) => object.metadata.uid);
    const before = claims();

    expect((await newer.ensure("user-a")).power).toBe("off");
    expect((await newer.ensure("user-b")).power).toBe("on");

    const deployments = [...kube.objects.values()].filter((object) => object.kind === "Deployment");
    expect(deployments.map((object) => [object.spec.template.spec.containers[0].image, object.spec.replicas])).toEqual([
      ["braid-agent-box:def", 0],
      ["braid-agent-box:def", 1],
    ]);
    expect(claims()).toEqual(before);
  });

  it("um disco novo na configuracao nao mexe no volume que ja existe (o cluster recusaria)", async () => {
    const { kube, host } = place();
    await host.ensure("user-a");
    const bigger = new KubernetesComputerHost({ kube: new KubernetesClient(kube.transport), masterSecret: MASTER, spec: { ...spec, storage: "20Gi", storageClass: "rapida" }, pollMs: 1 });

    await bigger.ensure("user-a");
    await bigger.ensure("user-b");

    expect(kube.objects.get(paths.claim).spec).toEqual({ accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "5Gi" } } });
    const other = [...kube.objects.values()].find((object) => object.metadata.name === `${userBoxId("user-b")}-workspace`);
    expect(other.spec).toMatchObject({ resources: { requests: { storage: "20Gi" } }, storageClassName: "rapida" });
  });

  it("acordar desiste depois do prazo se o pod nao fica pronto", async () => {
    const { kube, host } = place({ wakeTimeoutMs: 20 });
    kube.holdStart(name);

    await expect(host.wake("user-a")).rejects.toThrow("did not answer in time");
  });

  it("apagar apaga os quatro, um por um e pelo nome, sem tocar no de outra pessoa", async () => {
    const { kube, host, writes } = place();
    await host.ensure("user-a");
    await host.ensure("user-b");
    const before = writes().length;

    await host.delete("user-a");

    expect(writes().slice(before)).toEqual([`DELETE ${paths.service}`, `DELETE ${paths.deployment}`, `DELETE ${paths.claim}`, `DELETE ${paths.secret}`]);
  });

  it("apagar so termina quando o volume sumiu, e desiste depois do prazo", async () => {
    const { kube, host } = place();
    await host.ensure("user-a");
    kube.lingering.set(paths.claim, 3);

    await host.delete("user-a");
    expect(kube.objects.has(paths.claim)).toBe(false);

    const stuck = place({ deleteTimeoutMs: 20 });
    await stuck.host.ensure("user-a");
    stuck.kube.lingering.set(paths.claim, Number.MAX_SAFE_INTEGER);
    await expect(stuck.host.delete("user-a")).rejects.toThrow("was not removed in time");
  });

  it("as operacoes de uma pessoa rodam uma de cada vez: apagar espera o acordar que esta no meio", async () => {
    const { kube, host } = place();
    await host.ensure("user-a");
    const answer = kube.holdStart(name);

    const waking = host.wake("user-a");
    const removing = host.delete("user-a");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(kube.calls.some((call) => call.method === "DELETE")).toBe(false);

    answer();
    await Promise.all([waking, removing]);
    expect(kube.objects.size).toBe(0);
  });

  it("um erro do Kubernetes sobe com o status e o motivo, nunca com o corpo (que poderia trazer o segredo)", async () => {
    const client = new KubernetesClient(async () => ({ status: 403, body: JSON.stringify({ reason: "Forbidden", message: "segredo-no-corpo" }) }));
    const host = new KubernetesComputerHost({ kube: client, masterSecret: MASTER, spec });

    await expect(host.ensure("user-a")).rejects.toThrow(/403 \(Forbidden\)/);
    await expect(host.ensure("user-a")).rejects.not.toThrow(/segredo-no-corpo/);
  });

  it("o cliente so toca os quatro tipos do computador", () => {
    expect(() => applyPath({ apiVersion: "rbac.authorization.k8s.io/v1", kind: "Role", metadata: { name: "x", namespace: "braid-boxes" } })).toThrow(/nao cria/);
  });
});
