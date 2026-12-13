"use client";

import type { Schedule, ScheduledTaskDto } from "@repo/contracts";
import { defaultSchedule } from "@repo/timeline";
import { useCallback, useEffect, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { BackLink, DetailFrame, DetailMessage } from "@/components/detail/detail-parts";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { scheduledTaskFailure } from "@/components/task-detail/scheduled-task-failure";
import { ScheduledTaskDetailView } from "@/components/task-detail/ScheduledTaskDetailView";
import { ScheduledTaskEditView } from "@/components/task-detail/ScheduledTaskEditView";
import { ScheduledTaskForm } from "@/components/task-detail/ScheduledTaskForm";
import { browserTimeZone } from "@/components/task-detail/task-recurrence-draft";
import { TaskKindMark } from "@/components/tasks/task-kind-mark";
import { ApiRequestError, newIdempotencyKey } from "@/lib/api/client-request";
import { createScheduledTask, getScheduledTask } from "@/lib/api/scheduled-tasks";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { scheduledDetailHref, scheduledListHref, scheduledRoutes } from "./scheduled-routes";

/** A criação da tarefa agendada: o formulário de sempre, sem a troca de tipo (aqui só existe a agendada). */
export function ScheduledTaskCreateScreen({ userId }: { userId: string }) {
  const router = useMotionRouter();
  const [schedule] = useState<Schedule>(() => defaultSchedule(new Date(), browserTimeZone()));
  const [idempotencyKey] = useState(newIdempotencyKey);

  return (
    <ScheduledTaskForm
      title="Nova tarefa agendada"
      initial={{ name: "", description: "", project: null }}
      initialSchedule={schedule}
      kindControl={() => <TaskKindMark kind="cron" tone="brand" />}
      onSubmit={async (input) => {
        const id = await createScheduledTask(input, { idempotencyKey });
        window.dispatchEvent(new Event(agendaRefreshEvent));
        router.replace(scheduledDetailHref(userId, id));
      }}
      failureMessage={(cause) => scheduledTaskFailure(cause, "create")}
      onLeave={() => router.replace(scheduledListHref(userId))}
    />
  );
}

type Load = { state: "loading" } | { state: "ready"; task: ScheduledTaskDto } | { state: "missing" | "error" };

/** Lê a tarefa agendada que as telas de detalhe e de edição abrem. `reload` relê sem voltar ao carregando. */
function useScheduledTaskLoad(scheduleId: string): { load: Load; reload: () => Promise<void> } {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const reload = useCallback(async () => {
    try {
      setLoad({ state: "ready", task: await getScheduledTask(scheduleId) });
    } catch (cause) {
      if (cause instanceof ApiRequestError && (cause.kind === "not_found" || cause.kind === "forbidden")) setLoad({ state: "missing" });
      else {
        setLoad((current) => (current.state === "ready" ? current : { state: "error" }));
        throw cause;
      }
    }
  }, [scheduleId]);
  useEffect(() => {
    void reload().catch(() => {});
  }, [reload]);
  return { load, reload };
}

function LoadMessage({ userId, load }: { userId: string; load: Exclude<Load, { state: "ready" }> }) {
  return (
    <DetailFrame leadLabel="Tarefa agendada" bodyLabel="Conteúdo da tarefa agendada" lead={<BackLink href={scheduledListHref(userId)} label="Voltar para Agendadas" />}>
      {load.state === "missing" ? <DetailMessage alert>Tarefa agendada não encontrada.</DetailMessage>
        : load.state === "error" ? <DetailMessage alert>Não foi possível carregar a tarefa agendada. Tente novamente.</DetailMessage>
        : <DetailMessage>Carregando tarefa agendada…</DetailMessage>}
    </DetailFrame>
  );
}

/**
 * O detalhe da tarefa agendada, na área das execuções: "Executar agora", o agendamento, o que ela pede à IA e as
 * execuções, cada uma levando ao detalhe da execução. A tela de sempre, só que lida pelas rotas das tarefas agendadas.
 */
export function ScheduledTaskDetailScreen({ userId, scheduleId }: { userId: string; scheduleId: string }) {
  const { load, reload } = useScheduledTaskLoad(scheduleId);
  const [notice, setNotice] = useState<string | null>(null);
  usePullRefresh(reload);
  if (load.state !== "ready") return <LoadMessage userId={userId} load={load} />;
  return (
    <ScheduledTaskDetailView
      userId={userId}
      task={load.task}
      routes={scheduledRoutes(userId, scheduleId)}
      notice={notice}
      onPull={async (alsoRead) => {
        setNotice(null);
        try {
          await Promise.all([reload(), alsoRead?.()]);
        } catch {
          setNotice("Não foi possível atualizar a tela.");
        }
      }}
    />
  );
}

/** A edição da tarefa agendada: o formulário da criação com o que está gravado. */
export function ScheduledTaskEditScreen({ userId, scheduleId }: { userId: string; scheduleId: string }) {
  const router = useMotionRouter();
  const { load } = useScheduledTaskLoad(scheduleId);
  if (load.state !== "ready") return <LoadMessage userId={userId} load={load} />;
  return <ScheduledTaskEditView task={load.task} schedule={load.task.schedule} onLeave={() => router.replace(scheduledDetailHref(userId, scheduleId))} />;
}
