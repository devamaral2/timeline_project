import { MACHINE_ID_PATTERN, MACHINE_NAME_PATTERN, MAX_MACHINE_NAME } from "@repo/contracts";
import { MACHINE_PAIR_PATH, MACHINE_PAIRINGS_PATH } from "@repo/contracts/device-key";
import { z } from "zod";
import { parseRequest } from "../../../http/validation";
import { authenticatedActor } from "../../../server/guards";
import type { AuthRoute } from "../../../server/routes";
import type { ManageMachinePairingUseCase, PairMachineUseCase } from "../usecases/machine-pairing.usecases";

export interface MachinePairingRouteDependencies {
  readonly manageMachinePairing: Pick<ManageMachinePairingUseCase, "open">;
  readonly pairMachine: Pick<PairMachineUseCase, "execute">;
}

const pairBody = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/),
    machineId: z.string().regex(MACHINE_ID_PATTERN),
    name: z.string().trim().min(1).max(MAX_MACHINE_NAME).regex(MACHINE_NAME_PATTERN),
  })
  .strict();

/** Ligar o programa dos modelos a conta (ADR 0100): o codigo so com sessao, e a troca dele pela chave sem nenhuma. */
export function machinePairingRoutes(dependencies: MachinePairingRouteDependencies): AuthRoute[] {
  return [
    {
      method: "POST",
      path: MACHINE_PAIRINGS_PATH,
      status: 201,
      authentication: "bearer",
      handler: async (request) => dependencies.manageMachinePairing.open(authenticatedActor(request)),
    },
    {
      method: "POST",
      path: MACHINE_PAIR_PATH,
      status: 201,
      handler: async (request) => dependencies.pairMachine.execute(parseRequest(pairBody, request.body), request.authContext),
    },
  ];
}
