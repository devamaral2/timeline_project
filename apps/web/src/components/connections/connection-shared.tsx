"use client";

import type { ComposioConnectionStatus, ComposioToolkitDto } from "@repo/contracts";

export const CONNECTION_FAILURE = "Não foi possível falar com o servidor. Tente novamente.";

export const CONNECTION_STATUS_LABEL: Record<ComposioConnectionStatus, string> = {
  ACTIVE: "Conectada",
  EXPIRED: "Expirada — reconecte",
  FAILED: "Falhou — reconecte",
  INACTIVE: "Desativada — reconecte",
};

/** O que o Composio manda de volta no `callbackUrl`: `status=success` ou `status=failed`. */
export function returnNotice(search: string): { ok: boolean; text: string } | null {
  const status = new URLSearchParams(search).get("status");
  if (status === "success") return { ok: true, text: "Conta conectada." };
  if (status === "failed") return { ok: false, text: "A conexão não foi concluída. Tente de novo." };
  return null;
}

/** Aceita apenas URLs `http:` ou `https:`; devolve `null` para esquemas inseguros ou valores inválidos. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** O logo do serviço, ou a inicial quando o Composio não tem um. */
export function ToolkitLogo({
  toolkit,
  className,
  size = 32,
}: {
  toolkit: Pick<ComposioToolkitDto, "name" | "logo">;
  className: string;
  size?: number;
}) {
  if (toolkit.logo) {
    // biome-ignore lint/performance/noImgElement: logo externo do Composio, sem passar pelo otimizador do Next.
    return <img className={className} src={toolkit.logo} alt="" width={size} height={size} loading="lazy" />;
  }
  return <span className={className} data-initial aria-hidden>{toolkit.name.slice(0, 1).toUpperCase()}</span>;
}
