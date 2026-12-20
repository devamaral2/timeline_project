import { userBoxId, userBoxUrl } from "@repo/runtime/user-box";
import type { BoxSpec } from "./config";
import type { KubeApplier } from "./kubernetes";
import { type BoxState, userBoxManifests } from "./manifests";

export interface EnsuredBox {
  boxId: string;
  url: string;
  state: BoxState;
}

/**
 * Garante que o usuario tem o box dele (ADR 0057) no estado pedido: aplica o Secret, o volume, o Deployment e o Service daquele
 * usuario, sempre os mesmos para o mesmo id. Pausado, o Deployment fica sem pod; o volume e o Secret ficam, e o box volta igual.
 * Pedir de novo nao cria outro box nem mexe no volume: so reaplica o que ja estava.
 */
export class UserBoxProvisioner {
  constructor(
    private readonly options: { kube: KubeApplier; masterSecret: string; spec: BoxSpec },
  ) {}

  async ensure(userId: string, state: BoxState = "running"): Promise<EnsuredBox> {
    for (const object of userBoxManifests({ userId, masterSecret: this.options.masterSecret, spec: this.options.spec, state })) {
      await this.options.kube.apply(object);
    }
    return { boxId: userBoxId(userId), url: userBoxUrl(userId, { namespace: this.options.spec.namespace }), state };
  }
}
