import { userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import type { ComputerHost } from "./computer-host";
import { KubernetesClient } from "./kubernetes";
import { KubernetesComputerHost } from "./kubernetes-computer-host";
import { FakeComputerHost } from "./testing/fake-computer-host";
import { fakeKubernetes } from "./testing/fake-kubernetes";

/** O que a suite precisa ver do lugar, por fora do contrato. */
interface Harness {
  host: ComputerHost;
  /** A identidade do disco da pessoa: muda se o volume for recriado; nada sem volume. */
  disk(userId: string): string | undefined;
  isOn(userId: string): boolean;
  /** Quantas coisas da pessoa ainda existem no lugar. */
  leftovers(userId: string): number;
  /** O computador demora a atender ate chamar o que volta daqui. */
  holdStart(userId: string): () => void;
  setBroken(broken: boolean): void;
}

function fakeHarness(): Harness {
  const host = new FakeComputerHost();
  return {
    host,
    disk: (userId) => host.computers.get(userId)?.disk,
    isOn: (userId) => host.computers.get(userId)?.on ?? false,
    leftovers: (userId) => (host.computers.has(userId) ? 1 : 0),
    holdStart: (userId) => host.holdStart(userId),
    setBroken: (broken) => {
      host.broken = broken;
    },
  };
}

const spec = { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never" as const, storage: "5Gi", memoryLimit: "2Gi", cpuLimit: "1", egressProxy: "http://10.43.0.200:3128" };

function kubernetesHarness(): Harness {
  const kube = fakeKubernetes();
  const host = new KubernetesComputerHost({ kube: new KubernetesClient(kube.transport), spec, pollMs: 1 });
  const of = (userId: string) => [...kube.objects.values()].filter((object) => object.metadata.name.startsWith(userBoxId(userId)));
  return {
    host,
    disk: (userId) => of(userId).find((object) => object.kind === "PersistentVolumeClaim")?.metadata.uid,
    isOn: (userId) => (of(userId).find((object) => object.kind === "Deployment")?.spec.replicas ?? 0) > 0,
    leftovers: (userId) => of(userId).length,
    holdStart: (userId) => kube.holdStart(userBoxId(userId)),
    setBroken: (broken) => {
      kube.broken = broken;
    },
  };
}

describe.each([
  ["a implementacao de mentira", fakeHarness],
  ["o Kubernetes, com o transporte de mentira", kubernetesHarness],
])("o contrato do lugar onde o computador roda, em %s (ADR 0064)", (_name, harness) => {
  it("garantir que existe cria o computador dormindo, com disco, e devolve o endereco", async () => {
    const { host, disk, isOn } = harness();

    const computer = await host.ensure("user-a");

    expect(computer.power).toBe("off");
    expect(computer.address).toMatch(/^http:\/\//);
    expect(disk("user-a")).toBeDefined();
    expect(isOn("user-a")).toBe(false);
  });

  it("garantir de novo nao muda se esta ligado ou dormindo, nem troca o disco", async () => {
    const { host, disk, isOn } = harness();
    await host.ensure("user-a");
    const first = disk("user-a");

    expect((await host.ensure("user-a")).power).toBe("off");
    await host.wake("user-a");
    expect((await host.ensure("user-a")).power).toBe("on");

    expect(isOn("user-a")).toBe(true);
    expect(disk("user-a")).toBe(first);
  });

  it("acordar so termina quando o computador atende", async () => {
    const { host, holdStart, isOn } = harness();
    const { address } = await host.ensure("user-a");
    const answer = holdStart("user-a");
    let done: { address: string } | undefined;

    const waking = host.wake("user-a").then((result) => {
      done = result;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBeUndefined();

    answer();
    await waking;
    expect(done).toEqual({ address });
    expect(isOn("user-a")).toBe(true);
  });

  it("pausar desliga e guarda o disco; acordar volta com o mesmo disco", async () => {
    const { host, disk, isOn } = harness();
    await host.wake("user-a");
    const first = disk("user-a");

    await host.pause("user-a");
    await host.pause("user-a");
    expect(isOn("user-a")).toBe(false);
    expect(disk("user-a")).toBe(first);

    await host.wake("user-a");
    expect(isOn("user-a")).toBe(true);
    expect(disk("user-a")).toBe(first);
  });

  it("pausar quem nao tem computador nao cria nada", async () => {
    const { host, leftovers } = harness();

    await host.pause("user-a");

    expect(leftovers("user-a")).toBe(0);
  });

  it("dar o endereco: nada sem computador, e o mesmo ligado ou dormindo", async () => {
    const { host } = harness();
    expect(await host.address("user-a")).toBeUndefined();

    const { address } = await host.ensure("user-a");

    expect(await host.address("user-a")).toBe(address);
    await host.wake("user-a");
    expect(await host.address("user-a")).toBe(address);
    await host.pause("user-a");
    expect(await host.address("user-a")).toBe(address);
    expect((await host.ensure("user-b")).address).not.toBe(address);
  });

  it("apagar remove tudo da pessoa, inclusive o volume; repetir e seguro e o de outra pessoa fica", async () => {
    const { host, disk, isOn, leftovers } = harness();
    await host.wake("user-a");
    await host.wake("user-b");
    const other = disk("user-b");

    await host.delete("user-a");
    await host.delete("user-a");
    await host.delete("nunca-teve");

    expect(leftovers("user-a")).toBe(0);
    expect(await host.address("user-a")).toBeUndefined();
    expect(disk("user-b")).toBe(other);
    expect(isOn("user-b")).toBe(true);
  });

  it.each(["ensure", "wake", "pause", "delete", "address"] as const)("uma falha do lugar em %s e um erro, e repetir depois funciona", async (operation) => {
    const { host, disk, setBroken } = harness();
    await host.ensure("user-a");
    const first = disk("user-a");

    setBroken(true);
    await expect(host[operation]("user-a")).rejects.toThrow();
    expect(disk("user-a")).toBe(first);

    setBroken(false);
    await host[operation]("user-a");
  });
});
