import { MACHINE_ERROR_MESSAGES, type MachineErrorCode } from "@repo/contracts";

/** A pessoa ja tem o maximo de maquinas e esta e nova. */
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
