"use client";

import type { DeployRunSnapshot, TaskDto } from "@repo/contracts";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { TaskStatusGlyph } from "@/components/tasks/task-status-glyph";
import { deployRunFacts, deployRunStatusLabel } from "@/lib/deploy/deploy-run-model";
import styles from "./deploy-detail.module.css";
import taskStyles from "@/components/task-detail/task-detail.module.css";

/**
 * O topo da tarefa de deploy: o tipo `deploy` em mono, o título serifado, uma linha mono com o commit e a mensagem e o
 * status do agente solto à direita. Sem a pílula de situação: a tarefa de deploy não tem situação (ADR 0023).
 */
export function DeployTaskHeader({ task, run }: { task: TaskDto; run: DeployRunSnapshot }) {
  const facts = deployRunFacts(run);

  return (
    <header className={taskStyles.header}>
      <TaskKindMark kind={task.kind} tone="brand" />
      <h1 className={taskStyles.title}>{task.name}</h1>
      <p className={styles.commitLine}>
        <span className={styles.commit}>{facts.commit}</span>
        {facts.message ? <span className={styles.message}>{facts.message}</span> : null}
      </p>
      <div className={taskStyles.chips}>
        <span className={taskStyles.agentStatus}>
          {deployRunStatusLabel(run.status)}
          <span aria-hidden className={taskStyles.glyph}><TaskStatusGlyph actor="agent" status={run.status} size={16} /></span>
        </span>
      </div>
    </header>
  );
}
