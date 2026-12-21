import type { KubeTransport } from "../kubernetes";

// biome-ignore lint/suspicious/noExplicitAny: os objetos do Kubernetes como o teste os le.
type StoredObject = any;

/**
 * Um servidor do Kubernetes de mentira, em memoria, atras do transporte: apply cria ou atualiza, GET responde 404 quando nao ha e
 * DELETE apaga. O Deployment ganha o status que o cluster daria, com o pod pronto a menos que `holdStart` o segure.
 */
export function fakeKubernetes() {
  const objects = new Map<string, StoredObject>();
  const calls: Parameters<KubeTransport>[0][] = [];
  const held = new Set<string>();
  /** Quantas leituras um objeto apagado ainda responde, como um volume com o pod por sair. */
  const lingering = new Map<string, number>();
  const state = { broken: false, objects, calls, lingering };
  let uids = 0;

  const reply = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });

  const transport: KubeTransport = async (input) => {
    calls.push(input);
    if (state.broken) return reply(500, { reason: "InternalError" });
    const path = input.path.split("?")[0] as string;
    const current = objects.get(path);
    if (input.method === "PATCH") {
      const next = JSON.parse(input.body) as StoredObject;
      const changed = JSON.stringify(current?.spec) !== JSON.stringify(next.spec);
      const uid = current?.metadata.uid ?? `uid-${++uids}`;
      const generation = current ? current.metadata.generation + (changed ? 1 : 0) : 1;
      objects.set(path, { ...next, metadata: { ...next.metadata, uid, generation } });
      return reply(200, {});
    }
    if (!current) return reply(404, { reason: "NotFound" });
    if (input.method === "DELETE") {
      if (!lingering.get(path)) objects.delete(path);
      return reply(200, {});
    }
    if (input.method !== "GET") return reply(405, { reason: "MethodNotAllowed" });
    const left = lingering.get(path);
    if (left !== undefined && calls.some((call) => call.method === "DELETE" && call.path.split("?")[0] === path)) {
      if (left <= 1) {
        lingering.delete(path);
        objects.delete(path);
      } else {
        lingering.set(path, left - 1);
      }
    }
    if (current.kind !== "Deployment") return reply(200, current);
    const replicas = current.spec.replicas as number;
    return reply(200, {
      ...current,
      status: {
        observedGeneration: current.metadata.generation,
        replicas,
        updatedReplicas: replicas,
        readyReplicas: held.has(current.metadata.name) ? 0 : replicas,
      },
    });
  };

  return Object.assign(state, {
    transport,
    /** O pod deste Deployment nao fica pronto ate chamar o que volta daqui. */
    holdStart(deployment: string): () => void {
      held.add(deployment);
      return () => void held.delete(deployment);
    },
  });
}
