import type { FreeUsageDto, ModelOptionsDto, ModelProvider } from "@repo/contracts";
import { FREE_PROVIDER_ID } from "@repo/contracts";

/**
 * O uso grátis na tela (spec #436, ticket #493): os textos e a leitura do que o servidor diz (`FreeUsageDto`). Sem React nem
 * CSS, para o gerador de fixtures do mobile o importar e o Android dizer o mesmo (#494).
 */
export const FREE_USAGE_TEXTS = {
  title: "Uso grátis",
  intro: "O app oferece um total de pedidos grátis para você começar sem chave. Cada mensagem ao agente, tarefa agendada e transcrição conta um pedido; título, resumo e nova tentativa não contam.",
  available: "O modelo grátis aparece no seletor do chat enquanto houver pedidos, mesmo com a sua chave salva.",
  unlimited: "Você administra o app: não tem limite de pedidos e pode usar qualquer modelo do OpenRouter com a chave do app.",
  connect: "Ligar um provedor",
  badgeAvailable: "Grátis",
  badgeSpent: "Esgotado",
  badgeUnlimited: "Sem limite",
  used: (used: number, limit: number, remaining: number) =>
    `Você usou ${used} de ${limit} pedidos grátis. ${remaining === 1 ? "Resta 1" : `Restam ${remaining}`}.`,
  spent: (limit: number) => `Você usou os seus ${limit} pedidos grátis. Salve a chave de um provedor abaixo para continuar.`,
  /** O que o seletor do chat escreve ao lado do modelo grátis. */
  rowRemaining: (remaining: number) => (remaining === 1 ? "resta 1" : `restam ${remaining}`),
  rowUnlimited: "sem limite",
  /** O aviso do campo do chat sem nenhum provedor ligado e sem o grátis (o `GET /api/requests/model/options` responde 404). */
  chatOff: "Nenhum provedor de modelos está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.",
  chatOffSpent: (limit: number) =>
    `Você já usou os seus ${limit} pedidos grátis e nenhum provedor está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.`,
} as const;

export type FreeUsageState = "available" | "spent" | "unlimited";

/** O que a página Modelos e agentes mostra do uso grátis. `used` e `limit` só no que tem limite. */
export interface FreeUsageView {
  state: FreeUsageState;
  tone: "ok" | "warning";
  badge: string;
  text: string;
  /** O que ainda vale enquanto há pedidos; ausente quando acabou. */
  hint?: string;
  used?: number;
  limit?: number;
}

/** `null` quando este ambiente não tem o uso grátis. */
export function freeUsageView(usage: FreeUsageDto): FreeUsageView | null {
  const texts = FREE_USAGE_TEXTS;
  if (usage.status === "off") return null;
  if (usage.status === "unlimited") return { state: "unlimited", tone: "ok", badge: texts.badgeUnlimited, text: texts.unlimited, hint: texts.available };
  const { used, limit, remaining } = usage;
  if (remaining <= 0) return { state: "spent", tone: "warning", badge: texts.badgeSpent, text: texts.spent(limit), used, limit };
  return { state: "available", tone: "ok", badge: texts.badgeAvailable, text: texts.used(used, limit, remaining), hint: texts.available, used, limit };
}

/** O que o seletor escreve ao lado do modelo grátis ("restam 7"); `undefined` nos outros modelos. */
export function freeRowNote(options: ModelOptionsDto, provider: ModelProvider, model: string): string | undefined {
  const { free } = options;
  if (provider !== FREE_PROVIDER_ID || !free || free.status === "off" || free.model !== model) return undefined;
  return free.status === "unlimited" ? FREE_USAGE_TEXTS.rowUnlimited : FREE_USAGE_TEXTS.rowRemaining(free.remaining);
}

/** O aviso do chat sem nenhum provedor ligado: só fala do grátis quando ele acabou. `free` é o que o servidor disse, ou `null`. */
export function chatOffText(free: FreeUsageDto | null | undefined): string {
  return free?.status === "limited" && free.remaining <= 0 ? FREE_USAGE_TEXTS.chatOffSpent(free.limit) : FREE_USAGE_TEXTS.chatOff;
}
