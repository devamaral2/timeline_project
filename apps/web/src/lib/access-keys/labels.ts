/** Os textos de uma chave de acesso na lista. Datas no fuso de quem olha. */

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function isExpired(expiresAt: string | null, now = new Date()): boolean {
  return expiresAt !== null && new Date(expiresAt) <= now;
}

export function expiryLabel(expiresAt: string | null, now = new Date()): string {
  if (expiresAt === null) return "Não vence";
  return `${isExpired(expiresAt, now) ? "Vencida em" : "Vale até"} ${day(expiresAt)}`;
}

export function lastUsedLabel(lastUsedAt: string | null): string {
  return lastUsedAt === null ? "Nunca usada" : `Último uso: ${day(lastUsedAt)} às ${time(lastUsedAt)}`;
}

export const createdLabel = (createdAt: string) => `Criada em ${day(createdAt)}`;

/** A data em que vence uma chave criada agora e valida por `days` dias; sem dias, ela nao vence. */
export function expiryFrom(days: number | null, now = new Date()): string | undefined {
  return days === null ? undefined : new Date(now.getTime() + days * 86_400_000).toISOString();
}

/** Quanto esperar depois do limite de criacao, a partir do `retry-after`. */
export function waitLabel(seconds: number | null): string {
  if (seconds === null) return "um pouco";
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
}
