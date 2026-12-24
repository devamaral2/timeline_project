import type { LocalProgram, LocalResponderDto } from "@repo/contracts";

const PROGRAM_NAMES: Record<Exclude<LocalProgram, "local-model">, string> = {
  claude: "Claude (local)",
  opencode: "OpenCode (local)",
  codex: "Codex (local)",
};

/**
 * Quem respondeu na conversa com um programa do computador da pessoa (ADR 0032), como a lista, o detalhe e o rastro o
 * nomeiam: o programa, ou o nome do modelo quando quem respondeu foi o modelo do computador.
 */
export function localName(local: LocalResponderDto | undefined): string {
  if (local && local.program !== "local-model") return PROGRAM_NAMES[local.program];
  return local?.model ?? "No seu computador";
}

/** Por que o campo de mensagem da conversa local fica desligado: so o computador de origem roda o programa dela. */
export const LOCAL_READ_ONLY_TEXT = "Só o computador de origem continua esta conversa. Aqui você pode lê-la e mudar a situação.";
