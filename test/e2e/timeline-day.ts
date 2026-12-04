/** O fuso da timeline do produto: é nele que a agenda e a API contam o "dia". */
export const TIMELINE_ZONE = "America/Sao_Paulo";

/** O dia civil de hoje em São Paulo (`YYYY-MM-DD`): a agenda abre nele, então a tarefa de hoje aparece sem navegar. */
export function todayInTimeline(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMELINE_ZONE }).format(new Date());
}
