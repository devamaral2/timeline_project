import type { ModelEffort } from "@repo/contracts";
import type { ModelSelectionControls } from "@/lib/agent-chat/model-selection-store";

/** Troca o modelo ou o nível da escolha, como a folha do seletor entrega: a escolha inteira. */
export function pick(controls: ModelSelectionControls, change: { model?: string; effort?: ModelEffort }): void {
  if (!controls.selection) throw new Error("O seletor ainda não tem escolha.");
  controls.choose({ asked: { ...controls.selection, ...change }, memory: controls.memory });
}
