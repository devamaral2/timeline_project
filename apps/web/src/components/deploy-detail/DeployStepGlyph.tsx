import type { DeployStepState } from "@repo/contracts";
import type { AgentStatus } from "@/lib/tasks/agent-card";
import { AgentStatusIcon } from "@/components/tasks/agent-status-icon";
import styles from "./deploy-detail.module.css";

/** O glifo de status de agente que desenha cada estado da etapa: o mesmo ícone quadrado, nos estados que ele já cobre. */
const GLYPH: Record<DeployStepState, AgentStatus> = {
  pending: "queued",
  running: "running",
  passed: "completed",
  failed: "failed",
  stopped: "interrupted",
  warning: "completed",
  skipped: "preparing",
};

/**
 * O glifo da etapa, decorativo (o estado sai por extenso ao lado). A cor segue a seção "Cor" do design system: aviso em
 * `warning`, falha em `destructive`, o resto em `muted-foreground`, e o `data-tone` do invólucro vence a cor própria do
 * ícone onde ela difere (interrompida e aviso).
 */
export function DeployStepGlyph({ state, size = 16 }: { state: DeployStepState; size?: number }) {
  return (
    <span aria-hidden className={styles.glyph} data-state={state}>
      <AgentStatusIcon status={GLYPH[state]} size={size} />
    </span>
  );
}
