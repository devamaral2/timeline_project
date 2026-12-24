import { MACHINE_ERROR_MESSAGES, type MachineErrorCode } from "@repo/contracts";

/**
 * Uma recusa do registro, com o `code` que as telas traduzem: a pessoa ja tem o maximo de maquinas e esta e nova
 * (`machine_limit_reached`), o modelo pedido nao esta no relato da maquina (`model_not_on_machine`) ou nao cabe nela
 * (`model_does_not_fit`).
 */
export class MachineError extends Error {
  constructor(readonly code: MachineErrorCode) {
    super(MACHINE_ERROR_MESSAGES[code]);
    this.name = "MachineError";
  }
}

/** A maquina que nao existe para quem pede: de outra pessoa ou ja removida. */
export class MachineNotFoundError extends Error {
  constructor() {
    super("Computador não encontrado.");
    this.name = "MachineNotFoundError";
  }
}
