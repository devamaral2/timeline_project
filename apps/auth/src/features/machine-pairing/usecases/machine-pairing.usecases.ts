import { DEVICE_KEY_PREFIX, type MachinePairingDto, type PairedMachineDto } from "@repo/contracts/device-key";
import type { MachinePairingRepository } from "../../../auth-core/persistence/machine-pairing.repository";
import type { AuthorizationService } from "../../../auth-core/security/authorization.service";
import { generateSecretToken, hashSecretToken } from "../../../auth-core/security/secret-token";
import type { Clock } from "../../../common/clock";
import type { RequestContext } from "../../../common/request-context";
import type { SecretGenerator } from "../../../common/secret-generator";
import { SECURITY_POLICY } from "../../../config/security-policy";
import type { AuthenticatedActor } from "../../../domain/users/user";
import type { RateLimiter } from "../../login-with-password/services/rate-limit/rate-limiter";
import { refuseToken } from "../../login-with-password/services/rate-limit/refuse-token";

/** A pessoa, com sessao, pede o codigo que o programa dos modelos usa para entrar na conta dela, e tira a entrada de um computador. */
export class ManageMachinePairingUseCase {
  constructor(
    private readonly authorization: Pick<AuthorizationService, "currentUser">,
    private readonly pairings: Pick<MachinePairingRepository, "open" | "revoke">,
    private readonly clock: Clock,
  ) {}

  /** O codigo em claro so existe neste retorno. */
  async open(actor: AuthenticatedActor): Promise<MachinePairingDto> {
    const { userId } = await this.authorization.currentUser(actor);
    const code = generateSecretToken(24);
    const expiresAt = new Date(this.clock.now().getTime() + SECURITY_POLICY.machinePairingTtlSeconds * 1000);
    await this.pairings.open({ userId, codeHash: hashSecretToken(code), expiresAt });
    return { code, expiresAt: expiresAt.toISOString() };
  }

  /** Remover o computador da lista (o proxy ja conferiu a sessao e a permissao): a chave dele para de valer na hora. */
  async revokeMachine(userId: string, machineId: string, context: RequestContext): Promise<void> {
    await this.pairings.revoke({ userId, machineId, now: this.clock.now(), context });
  }
}

/** O programa, sem sessao, troca o codigo pela chave do computador dele. A tentativa com um codigo ruim conta por endereco. */
export class PairMachineUseCase {
  constructor(
    private readonly pairings: Pick<MachinePairingRepository, "pair">,
    private readonly limiter: RateLimiter,
    private readonly clock: Clock,
    private readonly secrets: SecretGenerator,
  ) {}

  async execute(input: { code: string; machineId: string; name: string }, context: RequestContext): Promise<PairedMachineDto> {
    const now = this.clock.now();
    const key = `${DEVICE_KEY_PREFIX}${this.secrets.randomBytes(32).toString("base64url")}`;
    const paired = await this.pairings.pair({
      codeHash: hashSecretToken(input.code), keyId: this.secrets.randomId(), keyHash: hashSecretToken(key), machineId: input.machineId, label: input.name, now, context,
    });
    if (!paired) return refuseToken(this.limiter, { scope: "machine_pairing", context, now, reason: "unknown, used or expired pairing code" });
    return { key };
  }
}
