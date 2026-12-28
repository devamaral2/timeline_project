import type { MachinePairingDto } from "@repo/contracts/device-key";
import { authedFetch } from "@/lib/api/authed-fetch";
import { EMPTY_JSON } from "@/lib/session/session-change";

/** O código de uso único e o endereço com que o programa dos modelos fala (ADR 0098). */
export interface LocalModelsPairing extends MachinePairingDto {
  gateway: string;
}

export const createLocalModelsPairing = () => authedFetch<LocalModelsPairing>("/api/session/local-models-pairing", { method: "POST", ...EMPTY_JSON });

/** O comando que a pessoa cola no terminal: baixa o instalador deste mesmo web e o roda com o código. */
export const installCommand = (web: string, { gateway, code }: Pick<LocalModelsPairing, "gateway" | "code">): string =>
  `curl -fsSL ${web}/local-models/install.sh | sh -s -- ${web} ${gateway} ${code}`;
