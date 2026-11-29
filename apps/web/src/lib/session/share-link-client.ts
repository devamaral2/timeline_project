"use client";

import { SHARE_LINK_PAGE_PATH } from "@repo/contracts/share-link";
import { authedFetch } from "@/lib/api/authed-fetch";
import type { CreatedShareLink, ShareLinkStatus } from "./auth-service";

const PATH = "/api/session/share-link";

export const readShareLink = () => authedFetch<ShareLinkStatus>(PATH, { cache: "no-store" });
export const createShareLink = () => authedFetch<CreatedShareLink>(PATH, { method: "POST" });
export const revokeShareLink = () => authedFetch<void>(PATH, { method: "DELETE" });

/**
 * O endereco que o dono envia. O segredo vai no fragmento (`#`), que o navegador nao manda ao servidor: ele nao
 * aparece em log de acesso nem em `Referer`.
 */
export function shareLinkUrl(token: string): string {
  return `${window.location.origin}${SHARE_LINK_PAGE_PATH}#${token}`;
}
