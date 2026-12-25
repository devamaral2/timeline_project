"use client";

import type { ComposioConnectionStatus, ComposioToolkitDto } from "@repo/contracts";
import Link from "next/link";
import { DetailMessage } from "@/components/detail/detail-parts";
import { modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { ApiRequestError } from "@/lib/api/client-request";
import styles from "./connections.module.css";

export const CONNECTION_FAILURE = "Não foi possível falar com o servidor. Tente novamente.";

export const COMPOSIO_KEY_MISSING =
  "Falta a sua chave do Composio. Salve-a em Provedores para ver o catálogo e ligar as suas contas; ela vale depois de conferida.";

/** A API responde 409 nas rotas de Conexões quando quem pede não tem uma chave do Composio utilizável. */
export function isKeyMissing(error: unknown): boolean {
  return error instanceof ApiRequestError && error.kind === "conflict";
}

/** No lugar da tela, sem chave: o que falta e o caminho até Provedores. Nem o catálogo aparece. */
export function ComposioKeyMissing({ userId }: { userId: string }) {
  return (
    <div className={styles.keyMissing}>
      <DetailMessage>{COMPOSIO_KEY_MISSING}</DetailMessage>
      <Link href={modelSettingsHref(userId)} className={styles.action} data-primary>Abrir Provedores</Link>
    </div>
  );
}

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
/** O aviso de quando a atualizacao do guia passa do limite (3 por servico em 7 dias, contado na API). */
export const GUIDE_REFRESH_LIMIT_NOTICE = "O guia deste serviço já foi atualizado 3 vezes nesta semana.";

const SHORT_DATE = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" });

/** No lugar do botao de atualizar o guia, enquanto o limite da semana nao libera: "… · libera em 23/12". */
export function guideRefreshLockLabel(refreshAvailableAt: string): string {
  return `Limite de 3 atualizações por semana · libera em ${SHORT_DATE.format(new Date(refreshAvailableAt))}`;
}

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
