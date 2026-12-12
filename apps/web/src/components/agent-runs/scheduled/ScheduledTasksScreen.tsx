"use client";

import type { AgentTaskStatus, ScheduledTaskDto } from "@repo/contracts";
import { scheduleLabel } from "@repo/timeline";
import { CalendarClock, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BackLink } from "@/components/detail/detail-parts";
import { ProjectLine } from "@/components/projects/project-line";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { listScheduledTasks } from "@/lib/api/scheduled-tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { SCHEDULED_IDLE_POLL_MS, scheduledTaskStatusName } from "@/lib/tasks/scheduled-task";
import { momentLabel } from "@/lib/tasks/task-read-model";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import styles from "../agent-runs.module.css";
import { scheduledDetailHref, scheduledNewHref } from "./scheduled-routes";


/**
 * As tarefas agendadas do usuário, na área das execuções: o nome, o agendamento por extenso, o estado e a próxima vez.
 * Cada uma leva ao detalhe (executar agora, alterar o agendamento, as execuções, editar e excluir). A lista vem de
 * `GET /api/requests/scheduled`, que o backend ainda não tem (S26): enquanto isso a tela avisa que não carregou em vez
 * de fingir que não há tarefas.
 */
export function ScheduledTasksScreen({ userId }: { userId: string }) {
  const [tasks, setTasks] = useState<ScheduledTaskDto[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setTasks(await listScheduledTasks());
    setFailed(false);
  }, []);

  useEffect(() => {
    load().catch(() => setFailed(true));
  }, [load]);
  usePullRefresh(load);
  useOpenAgentRefresh(tasks !== null, load, SCHEDULED_IDLE_POLL_MS);

  return (
    <main id="conteudo" className={page.frame}>
      <section className={page.lead} aria-label="Resumo das tarefas agendadas">
        <BackLink href={`/${userId}/execucoes`} label="Voltar às execuções" />
        <div className={styles.headRow}>
          <h1 className={page.eyebrow}>{tasks ? `${tasks.length} ${tasks.length === 1 ? "tarefa agendada" : "tarefas agendadas"}` : "Agendadas"}</h1>
          <Link href={scheduledNewHref(userId)} className={styles.newChat}>
            <Plus aria-hidden />
            Nova agendada
          </Link>
        </div>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Tarefas agendadas">
        {failed && !tasks ? (
          <p role="alert" className={styles.message}>Não foi possível carregar as tarefas agendadas.<button type="button" className={styles.retry} onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}>Tentar de novo</button></p>
        ) : !tasks ? (
          <ListSkeleton label="Carregando tarefas agendadas…" />
        ) : tasks.length === 0 ? (
          <div className={styles.empty}>
            <CalendarClock aria-hidden />
            <h2 className={styles.emptyTitle}>Nenhuma tarefa agendada</h2>
            <p className={styles.emptyText}>Uma tarefa agendada pede algo ao agente toda vez que o horário chega.</p>
            <Link href={scheduledNewHref(userId)} className={styles.retry}>Criar a primeira</Link>
          </div>
        ) : (
          <ul className={styles.runs} aria-label="Lista de tarefas agendadas">
            {tasks.map((task) => (
              <li key={task.id} className={styles.run}>
                <Link href={scheduledDetailHref(userId, task.id)} className={styles.runTitle}>{task.name}</Link>
                <span className={styles.runMeta}>
                  <span>{scheduledTaskStatusName((task.status ?? "queued") as AgentTaskStatus)}</span>
                  <span>{scheduleLabel(task.schedule)}</span>
                  {task.nextRunAt ? <span className={styles.when}>próxima: {momentLabel(task.nextRunAt)}</span> : null}
                  <ProjectLine project={task.project} markFirst />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
