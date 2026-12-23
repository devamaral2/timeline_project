import type { FreeUsageDto, ModelOptionsDto, ModelProvider } from "@repo/contracts";
import { FREE_PROVIDER_ID } from "@repo/contracts";

/**
 * O uso grátis na tela (spec #436, ticket #493): os textos e a leitura do que o servidor diz (`FreeUsageDto`). Sem React nem
 * CSS, para o gerador de fixtures do mobile o importar e o Android dizer o mesmo (#494).
 */
export const FREE_USAGE_TEXTS = {
  /** O que o seletor do chat escreve ao lado do modelo grátis. */
  rowRemaining: (remaining: number) => (remaining === 1 ? "resta 1" : `restam ${remaining}`),
  rowUnlimited: "sem limite",
  /** O aviso do campo do chat sem nenhum provedor ligado e sem o grátis (o `GET /api/requests/model/options` responde 404). */
  chatOff: "Nenhum provedor de modelos está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.",
  chatOffSpent: (limit: number) =>
    `Você já usou os seus ${limit} pedidos grátis e nenhum provedor está ligado. Salve a chave de um provedor em Configurações para usar o modelo no chat.`,
} as const;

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
