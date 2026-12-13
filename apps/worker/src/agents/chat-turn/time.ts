import { TIME_ZONE } from "@repo/domain";

/** A data e a hora por extenso, no fuso do usuario: o que a roteadora e os prompts leem como "agora". */
export function formatNow(now: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: TIME_ZONE, dateStyle: "full", timeStyle: "short" }).format(now);
}

/** O instante em ISO-8601 com o fuso do usuario (America/Sao_Paulo, UTC-03:00, sem horario de verao desde 2019). */
export function isoNow(now: Date): string {
  return `${new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19)}-03:00`;
}

export { TIME_ZONE };
