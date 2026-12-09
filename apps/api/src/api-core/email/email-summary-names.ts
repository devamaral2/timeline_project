/** O nome da tarefa do dia que guarda o resumo dos e-mails (o do prompt de hoje, `ops/hermes/cron/email-do-dia.md`). */
export const EMAIL_SUMMARY_TASK_NAME = "Ler e-mails do dia";

const MONTHS = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
] as const;

/** "E-mail do dia 24 de novembro de 2026" para o dia `AAAA-MM-DD`: meses em portugues, minusculos, dia sem zero a esquerda. */
export function emailSummaryTitle(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `E-mail do dia ${date} de ${MONTHS[(month ?? 1) - 1]} de ${year}`;
}
