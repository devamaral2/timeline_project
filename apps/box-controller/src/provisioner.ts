import { userBoxId, userBoxUrl } from "@repo/runtime/user-box";
import type { BoxSpec } from "./config";
import type { KubeApplier } from "./kubernetes";
import { userBoxManifests } from "./manifests";

export interface EnsuredBox {
  boxId: string;
  url: string;
}

/**
 * Garante que o usuario tem o box dele (ADR 0056): aplica o Secret, o volume, o Deployment e o Service daquele usuario, sempre os
 * mesmos para o mesmo id. Pedir de novo nao cria outro box nem mexe no volume: so reaplica o que ja estava.
 */
export class UserBoxProvisioner {
  constructor(
    private readonly options: { kube: KubeApplier; masterSecret: string; spec: BoxSpec },
  ) {}

  async ensure(userId: string): Promise<EnsuredBox> {
    for (const object of userBoxManifests({ userId, masterSecret: this.options.masterSecret, spec: this.options.spec })) {
      await this.options.kube.apply(object);
    }
    return { boxId: userBoxId(userId), url: userBoxUrl(userId, { namespace: this.options.spec.namespace }) };
  }
}
