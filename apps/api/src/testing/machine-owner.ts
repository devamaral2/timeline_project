import { ACCESS_KEY_OWNER_PATH } from "@repo/runtime/machine-owner";
import { vi } from "vitest";

/**
 * O dono da maquina nos testes da API (ADR 0037): a maquina guarda uma chave de acesso e o auth diz de quem ela e. Aqui o auth e
 * uma `fetch` trocada que responde so a pergunta do dono: a chave `bak_<usuario>` e do `<usuario>`, e `bak_revogada` e recusada
 * (401). Qualquer outro pedido segue para a `fetch` de antes. `vi.unstubAllEnvs()` e `vi.unstubAllGlobals()` desfazem tudo.
 */
export const REVOKED_OWNER_KEY = "bak_revogada";

/** A chave de acesso que o auth de teste atribui a `userId`. */
export const ownerKeyOf = (userId: string): string => `bak_${userId}`;

/** Liga o dono: a variavel da chave, o endereco do auth e o auth de teste. Sem `userId`, a maquina nao guarda chave. */
export function stubMachineOwner(userId: string | undefined, key: string | undefined = userId === undefined ? undefined : ownerKeyOf(userId)): void {
  const previous = globalThis.fetch;
  vi.stubEnv("AUTH_INTERNAL_URL", "http://127.0.0.1:3700");
  vi.stubEnv("BRAID_OWNER_ACCESS_KEY", key ?? "");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith(ACCESS_KEY_OWNER_PATH)) return previous(input, init);
    const sent = (JSON.parse(String(init?.body ?? "{}")) as { key?: string }).key ?? "";
    if (sent === REVOKED_OWNER_KEY || !sent.startsWith("bak_")) return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ userId: sent.slice("bak_".length) }), { status: 200, headers: { "content-type": "application/json" } });
  });
}
