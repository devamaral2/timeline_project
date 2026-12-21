import { userBoxUrl } from "@repo/runtime/user-box";
import type { ComputerHost, ComputerPower } from "./computer-host";
import type { BoxSpec } from "./config";
import type { KubeClient } from "./kubernetes";
import { type KubeObject, userBoxManifests } from "./manifests";

export interface KubernetesComputerHostOptions {
  kube: KubeClient;
  masterSecret: string;
  spec: BoxSpec;
  /** Quanto `wake` espera o computador atender. Padrao: 120 s. */
  wakeTimeoutMs?: number;
  /** Quanto `delete` espera o pod e o volume sumirem. Padrao: 60 s. */
  deleteTimeoutMs?: number;
  /** De quanto em quanto tempo pergunta ao cluster enquanto espera. Padrao: 500 ms. */
  pollMs?: number;
}

/** O que a espera le do Deployment. */
interface Rollout {
  metadata: { generation?: number };
  status?: { observedGeneration?: number; replicas?: number; updatedReplicas?: number; readyReplicas?: number };
}

/**
 * O computador de cada pessoa no Kubernetes da propria VPS (ADR 0057 e 0064): um Secret, um volume, um Deployment e um Service por
 * pessoa, ligado com um pod e dormindo sem nenhum. O controlador nao chega ao computador pela rede, entao "atende" e o pod pronto,
 * e pronto e a sonda em `/health`. As operacoes de uma mesma pessoa rodam uma de cada vez.
 */
export class KubernetesComputerHost implements ComputerHost {
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(private readonly options: KubernetesComputerHostOptions) {}

  ensure(userId: string): Promise<{ address: string; power: ComputerPower }> {
    return this.inTurn(userId, async () => {
      const power = (await this.power(userId)) ?? "off";
      await this.apply(userId, power);
      return { address: this.addressOf(userId), power };
    });
  }

  wake(userId: string): Promise<{ address: string }> {
    return this.inTurn(userId, async () => {
      await this.apply(userId, "on");
      const deployment = this.object(userId, "Deployment");
      await this.until(async () => answers((await this.options.kube.get(deployment)) as Rollout | undefined), this.options.wakeTimeoutMs ?? 120_000, "The computer did not answer in time");
      return { address: this.addressOf(userId) };
    });
  }

  pause(userId: string): Promise<void> {
    return this.inTurn(userId, async () => {
      if ((await this.power(userId)) !== undefined) await this.apply(userId, "off");
    });
  }

  delete(userId: string): Promise<void> {
    return this.inTurn(userId, async () => {
      // O inverso da criacao: a porta primeiro, depois quem usa o volume e o volume.
      for (const object of this.objects(userId, "off").reverse()) await this.options.kube.delete(object);
      // O volume fica ate o pod soltar: so termina quando ele sumiu.
      const slow = [this.object(userId, "Deployment"), this.object(userId, "PersistentVolumeClaim")];
      await this.until(
        async () => (await Promise.all(slow.map((ref) => this.options.kube.get(ref)))).every((found) => found === undefined),
        this.options.deleteTimeoutMs ?? 60_000,
        "The computer was not removed in time",
      );
    });
  }

  async address(userId: string): Promise<string | undefined> {
    return (await this.options.kube.get(this.object(userId, "Service"))) ? this.addressOf(userId) : undefined;
  }

  private addressOf(userId: string): string {
    return userBoxUrl(userId, { namespace: this.options.spec.namespace });
  }

  private objects(userId: string, power: ComputerPower, spec: BoxSpec = this.options.spec): KubeObject[] {
    return userBoxManifests({ userId, masterSecret: this.options.masterSecret, spec, power });
  }

  private object(userId: string, kind: string): KubeObject {
    return this.objects(userId, "off").find((object) => object.kind === kind) as KubeObject;
  }

  /** Se o computador esta ligado ou dormindo; nada quando ele nao existe. */
  private async power(userId: string): Promise<ComputerPower | undefined> {
    const deployment = (await this.options.kube.get(this.object(userId, "Deployment"))) as { spec?: { replicas?: number } } | undefined;
    if (!deployment) return undefined;
    return (deployment.spec?.replicas ?? 1) > 0 ? "on" : "off";
  }

  private async apply(userId: string, power: ComputerPower): Promise<void> {
    for (const object of this.objects(userId, power, await this.specFor(userId))) await this.options.kube.apply(object);
  }

  /**
   * O disco de quem ja tem volume continua como nasceu: tamanho e classe nao mudam num volume criado (o cluster recusa), entao um
   * valor novo na configuracao vale so para os computadores novos.
   */
  private async specFor(userId: string): Promise<BoxSpec> {
    const claim = (await this.options.kube.get(this.object(userId, "PersistentVolumeClaim"))) as
      | { spec?: { storageClassName?: string; resources?: { requests?: { storage?: string } } } }
      | undefined;
    if (!claim) return this.options.spec;
    const { storage: configured, storageClass: _ignored, ...rest } = this.options.spec;
    const storageClass = claim.spec?.storageClassName;
    return { ...rest, storage: claim.spec?.resources?.requests?.storage ?? configured, ...(storageClass ? { storageClass } : {}) };
  }

  private async until(done: () => Promise<boolean>, timeoutMs: number, message: string): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!(await done())) {
      if (Date.now() >= deadline) throw new Error(message);
      await new Promise((resolve) => setTimeout(resolve, this.options.pollMs ?? 500));
    }
  }

  private inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(userId) ?? Promise.resolve()).then(work, work);
    const settled = turn.catch(() => undefined).then(() => {
      if (this.turns.get(userId) === settled) this.turns.delete(userId);
    });
    this.turns.set(userId, settled);
    return turn;
  }
}

/** O pod novo esta de pe e pronto, e o antigo saiu. */
function answers(deployment: Rollout | undefined): boolean {
  const status = deployment?.status;
  if (!status) return false;
  return (
    (status.observedGeneration ?? 0) >= (deployment?.metadata.generation ?? 0) &&
    (status.replicas ?? 0) === 1 &&
    (status.updatedReplicas ?? 0) === 1 &&
    (status.readyReplicas ?? 0) === 1
  );
}
