import type { LocalResponderDto, TurnResponderDto } from "@repo/contracts";
import { localProgramSchema } from "@repo/contracts/schemas";

/** O programa da maquina que respondeu (`meta.program` da execucao) e o modelo relatado (`payload.model`). */
export function localOf(run: { payload: unknown; meta: Record<string, unknown> }): LocalResponderDto | undefined {
  const program = localProgramSchema.safeParse(run.meta.program);
  if (!program.success) return undefined;
  const model = (run.payload as { model?: unknown } | null)?.model;
  return { program: program.data, ...(typeof model === "string" && model ? { model } : {}) };
}

/**
 * Quem respondeu o turno local, na forma dos outros turnos: o provedor do programa e o modelo. O OpenCode chama o modelo de
 * `provedor/modelo`: quem respondeu e o provedor do comeco, e sem ele, o proprio OpenCode.
 */
export function localResponderOf({ program, model }: LocalResponderDto): TurnResponderDto {
  const withModel = (provider: string, name = model) => ({ provider, ...(name ? { model: name } : {}) });
  switch (program) {
    case "claude":
      return withModel("anthropic");
    case "codex":
      return withModel("openai");
    case "local-model":
      return withModel("local-model");
    case "opencode": {
      const slash = model?.indexOf("/") ?? -1;
      return model && slash > 0 ? withModel(model.slice(0, slash), model.slice(slash + 1)) : withModel("opencode");
    }
  }
}
