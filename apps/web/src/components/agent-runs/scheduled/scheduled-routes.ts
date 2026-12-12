import type { ScheduledTaskRoutes } from "@/components/task-detail/ScheduledTaskDetailView";

/** Onde mora a gestão das tarefas agendadas: dentro da área das execuções, e cada execução dela é uma execução de agente. */
export const scheduledListHref = (userId: string) => `/${userId}/execucoes/agendadas`;
export const scheduledNewHref = (userId: string) => `/${userId}/execucoes/agendadas/nova`;
export const scheduledDetailHref = (userId: string, scheduleId: string) => `/${userId}/execucoes/agendadas/${scheduleId}`;
export const scheduledEditHref = (userId: string, scheduleId: string) => `/${userId}/execucoes/agendadas/${scheduleId}/editar`;

export function scheduledRoutes(userId: string, scheduleId: string): ScheduledTaskRoutes {
  return {
    back: scheduledListHref(userId),
    backLabel: "Voltar para Agendadas",
    edit: scheduledEditHref(userId, scheduleId),
    run: (runId) => `/${userId}/execucoes/${runId}`,
    afterDelete: scheduledListHref(userId),
    self: scheduledDetailHref(userId, scheduleId),
  };
}
