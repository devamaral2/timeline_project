import { userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import { CHECK_DISK, runCheckComputer } from "./check-computer";
import { KubernetesClient } from "./kubernetes";
import { fakeKubernetes } from "./testing/fake-kubernetes";

/** O ambiente do pod do controlador sem os segredos: a conferencia nao precisa deles. */
const env = { AGENT_BOX_IMAGE: "braid-agent-box:abc", AGENT_BOX_EGRESS_PROXY: "http://10.43.0.200:3128", AGENT_BOX_STORAGE: "5Gi", AGENT_BOX_STORAGE_CLASS: "com-cota", AGENT_BOX_MEMORY_LIMIT: "2Gi" };
const name = userBoxId("braid-check-a");
const claim = `/api/v1/namespaces/braid-boxes/persistentvolumeclaims/${name}-workspace`;

function cluster() {
  const kube = fakeKubernetes();
  const run = (operation: string, userId: string) => runCheckComputer({ operation, userId, env, kube: new KubernetesClient(kube.transport), pollMs: 1, wakeTimeoutMs: 20 });
  return { kube, run };
}

describe("o computador de teste da conferencia (#444)", () => {
  it("nasce ligado, como os de verdade, com um volume pequeno na classe em uso, e responde o nome dele", async () => {
    const { kube, run } = cluster();

    expect(await run("create", "braid-check-a")).toBe(name);

    expect(kube.objects.get(claim).spec).toMatchObject({ storageClassName: "com-cota", resources: { requests: { storage: CHECK_DISK } } });
    const deployment = kube.objects.get(`/apis/apps/v1/namespaces/braid-boxes/deployments/${name}`);
    expect(deployment.spec.replicas).toBe(1);
    expect(deployment.spec.template.spec.containers[0]).toMatchObject({ image: "braid-agent-box:abc", resources: { limits: { memory: "2Gi" } } });
  });

  it("o que sobrou de uma conferencia interrompida sai antes, e apagar leva os quatro objetos", async () => {
    const { kube, run } = cluster();
    await run("create", "braid-check-a");
    const first = kube.objects.get(claim).metadata.uid;

    await run("create", "braid-check-a");
    expect(kube.objects.get(claim).metadata.uid).not.toBe(first);

    await run("delete", "braid-check-a");
    expect([...kube.objects.keys()]).toEqual([]);
  });

  it("nunca mexe no computador de uma pessoa: so aceita ids de conferencia", async () => {
    const { kube, run } = cluster();

    for (const userId of ["user-a", "0b6f2c1e-9a3d-4a55-8f0e-1c2d3e4f5a6b", "braid-check-", "braid-check-A"]) {
      await expect(run("delete", userId)).rejects.toThrow(/braid-check-/);
    }
    await expect(run("pause", "braid-check-a")).rejects.toThrow(/create|delete/);
    expect(kube.calls).toEqual([]);
  });

  it("um computador que nao fica pronto e erro", async () => {
    const { kube, run } = cluster();
    kube.holdStart(name);

    await expect(run("create", "braid-check-a")).rejects.toThrow(/did not answer/);
  });
});
