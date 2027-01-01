import { TIME_ZONE } from "@repo/domain";

/** A data e a hora por extenso, no fuso do usuario: o que a roteadora e os prompts leem como "agora". */
export function formatNow(now: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, dateStyle: "full", timeStyle: "short" }).format(now);
}

/** O instante em ISO-8601 com o fuso do usuario (America/Sao_Paulo, UTC-03:00, sem horario de verao desde 2019). */
export function isoNow(now: Date): string {
  return `${new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19)}-03:00`;
}

/** Ontem, hoje e os sete dias seguintes com a data: um modelo pequeno erra a conta de "amanhã" e de "sexta que vem" (ADR 0107). */
export function calendarLine(now: Date): string {
  const weekday = new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, weekday: "long" });
  const names: Record<number, string> = { [-1]: "ontem", 0: "hoje", 1: "amanhã" };
  const days = Array.from({ length: 9 }, (_, index) => {
    const offset = index - 1;
    const day = new Date(now.getTime() + offset * 24 * 60 * 60 * 1000);
    return `${names[offset] ? `${names[offset]} (${weekday.format(day)})` : weekday.format(day)} = ${isoNow(day).slice(0, 10)}`;
  });
  return `Calendário: ${days.join("; ")}.`;
}

export { TIME_ZONE };
