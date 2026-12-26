"use client";

import type { AccessKeySummary, CreatedAccessKey } from "@repo/contracts/access-key";
import { ApiError, authedFetch, sendWithSession } from "@/lib/api/authed-fetch";
import { EMPTY_JSON } from "@/lib/session/session-change";

/** As chaves de acesso da propria pessoa, pelo proxy do Next (`/api/session/access-keys`), que leva a sessao ao auth. */
const PATH = "/api/session/access-keys";

export interface AccessKeyList {
  keys: AccessKeySummary[];
  /** `null` quando a instalacao nao disse qual e o endereco do MCP. */
  mcpUrl: string | null;
}

/** O limite de criacao de chaves foi atingido. */
export class CreationLimitError extends Error {
  constructor(readonly retryAfterSeconds: number | null) {
    super("access key creation limit");
    this.name = "CreationLimitError";
  }
}

export const listAccessKeys = () => authedFetch<AccessKeyList>(PATH, { cache: "no-store" });

/** A chave inteira so existe nesta resposta. */
export async function createAccessKey(input: { name: string; expiresAt?: string }): Promise<CreatedAccessKey> {
  const response = await sendWithSession(PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after"));
    throw new CreationLimitError(seconds > 0 ? seconds : null);
  }
  if (!response.ok) throw new ApiError(response.status, `POST ${PATH} -> ${response.status}`);
  return (await response.json()) as CreatedAccessKey;
}

export const revokeAccessKey = (id: string) => authedFetch<void>(`${PATH}?id=${encodeURIComponent(id)}`, { method: "DELETE", ...EMPTY_JSON });
