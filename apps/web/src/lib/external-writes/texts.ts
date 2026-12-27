import type { ExternalWriteStatus } from "@repo/contracts";

/**
 * Os textos e as regras do cartão do pedido de aprovação (ADR 0095), fora do componente para o app Android ser conferido
 * contra eles (`scripts/mobile/fixtures/external-writes.ts`).
 */

const SERVICE_NAMES: Readonly<Record<string, string>> = { github: "GitHub" };
const serviceName = (service: string) => SERVICE_NAMES[service] ?? service;

export const STATUS_TEXTS: Record<Exclude<ExternalWriteStatus, "pending" | "unknown">, string> = {
  approved: "Aprovado. Executando…",
  executing: "Aprovado. Executando…",
  done: "Concluído",
  rejected: "Recusado. Nada foi enviado.",
  failed: "Falhou",
  expired: "Venceu sem resposta. Nada foi enviado.",
};

/** `expired` com motivo é o anulado (execução cancelada, conversa apagada), que não venceu pelo prazo. */
export function statusText(status: Exclude<ExternalWriteStatus, "pending">, detail: string | undefined, service: string): string {
  if (status === "unknown") return `Resultado desconhecido: confira no ${serviceName(service)} antes de pedir de novo.`;
  return status === "expired" && detail ? "Não vale mais." : STATUS_TEXTS[status];
}

export const eyebrowText = (service: string) => `Pedido de aprovação · ${serviceName(service)}`;

export const READ_OUTSIDE_WARNING = "O agente leu conteúdo de fora antes de pedir isto. Confira o destino e o texto antes de aprovar.";

/** O aviso de antes de "Liberar mesmo assim", pelo motivo que a API deu. */
export const REPOSITORY_WARNINGS = {
  public: "O repositório é público: o agente poderá fazer isto nele sem perguntar.",
  unknown: "Não deu para conferir se o repositório é público. Se for, o agente poderá fazer isto nele sem perguntar.",
} as const;

export const alwaysAllowHint = ({ action, target }: { action: string; target: string }) =>
  `Sempre permitir libera “${action}” em ${target}, sem perguntar de novo. Dá para desfazer em Configurações › Repositórios.`;

export const NOTHING_ALLOWED_TEXT = "Este pedido de aprovação já tinha sido decidido: nada novo foi liberado.";
export const DECISION_FAILED_TEXT = "Não foi possível registrar a sua resposta. Tente de novo.";
export const LOAD_FAILED_TEXT = "Não foi possível carregar os pedidos de aprovação.";

export const awaitingApprovalText = (count: number) => (count === 1 ? "Pedido aguardando aprovação" : `${count} pedidos aguardando aprovação`);

/** Acima disto o valor começa recolhido; ele está inteiro na página, e "Ver tudo" o abre. */
export const isLongValue = (value: string) => value.length > 280 || value.split("\n").length > 6;
