import type { ScheduledTaskRoutes } from "@/components/task-detail/ScheduledTaskDetailView";

/**
 * Onde moram as telas da tarefa agendada: criar, editar e o detalhe antigo ficam dentro da area das execucoes. A lista das
 * agendadas saiu (ADR 0045, emenda das quatro situacoes): a tarefa agendada e uma thread (o id da thread e o da tarefa), em
 * Rotinas ou Reservadas, e o detalhe dela e o da thread.
 */
export const executionsHref = (userId: string) => `/${userId}/execucoes`;
export const scheduledThreadHref = (userId: string, scheduleId: string) => `/${userId}/execucoes/threads/${encodeURIComponent(scheduleId)}`;
export const scheduledNewHref = (userId: string) => `/${userId}/execucoes/agendadas/nova`;
export const scheduledDetailHref = (userId: string, scheduleId: string) => `/${userId}/execucoes/agendadas/${scheduleId}`;
export const scheduledEditHref = (userId: string, scheduleId: string) => `/${userId}/execucoes/agendadas/${scheduleId}/editar`;

export function scheduledRoutes(userId: string, scheduleId: string): ScheduledTaskRoutes {
  return {
    back: scheduledThreadHref(userId, scheduleId),
    backLabel: "Voltar à thread",
    edit: scheduledEditHref(userId, scheduleId),
    run: (runId) => `/${userId}/execucoes/${runId}`,
    afterDelete: executionsHref(userId),
    self: scheduledDetailHref(userId, scheduleId),
  };
}
