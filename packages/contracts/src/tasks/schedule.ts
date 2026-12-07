/**
 * O agendamento da tarefa agendada (`cron`, ADR 0035). Quem calcula os horarios, o texto da regra e o que falta
 * preencher e `@repo/timeline`, para o servidor e os clientes chegarem aos mesmos instantes.
 */

export type ScheduleMode = "once" | "repeat" | "cron";

export type ScheduleFrequency = "hourly" | "daily" | "weekly" | "monthly";

export interface Schedule {
  mode: ScheduleMode;
  /** `YYYY-MM-DD`: o dia da execucao unica, ou desde quando a repeticao conta. */
  date: string;
  /** `HH:MM`. Na repeticao por hora, da o minuto e a primeira hora do dia. */
  time: string;
  frequency: ScheduleFrequency;
  interval: number;
  /** Bit 0 = domingo, como o `byWeekday` da recorrencia. */
  weekdays: number;
  monthDay: number;
  /** Expressao cron de cinco campos: minuto, hora, dia, mes e dia da semana. */
  expression: string;
  /** Nome IANA do fuso em que a data, a hora e a expressao valem. */
  timeZone: string;
}
