import { randomBytes } from "node:crypto";
import { userBoxId } from "@repo/runtime/user-box";
import { readConfig } from "./config";
import type { KubeClient } from "./kubernetes";
import { KubernetesComputerHost } from "./kubernetes-computer-host";

/**
 * O volume do computador de teste: pequeno para a conferencia escrever alem dele sem encher o disco do no quando a classe nao
 * impoe o limite, e acima do minimo de um sistema de arquivos (o XFS pede 300 MiB).
 */
export const CHECK_DISK = "384Mi";

/** So estes ids: a conferencia nunca cria nem apaga o computador de uma pessoa (os ids do auth nao comecam assim). */
const CHECK_ID = /^braid-check-[a-z0-9-]{1,40}$/;

export interface CheckComputerInput {
  operation: string;
  userId: string;
  /** O ambiente do pod do controlador: imagem, namespace, classe e limites. Os segredos dele nao sao usados. */
  env: Readonly<Record<string, string | undefined>>;
  kube: KubeClient;
  wakeTimeoutMs?: number;
  pollMs?: number;
}

/**
 * Cria (ligado) ou apaga um computador de teste, pelo mesmo caminho dos de verdade, e responde o nome dele. O auth nao o conhece:
 * nao conta no maximo de ligados, nao e reaplicado e so esta conferencia o apaga. O segredo mestre e descartavel, porque ninguem
 * chama as ferramentas dele.
 */
export async function runCheckComputer(input: CheckComputerInput): Promise<string> {
  const { operation, userId } = input;
  if (!CHECK_ID.test(userId)) throw new Error("The check only touches test computers: the id must start with braid-check-");
  if (operation !== "create" && operation !== "delete") throw new Error("Use: create <id> | delete <id>");
  const throwaway = () => randomBytes(32).toString("hex");
  const config = readConfig({ ...input.env, AGENT_BOX_STORAGE: CHECK_DISK, AGENT_BOX_MASTER_SECRET: throwaway(), BOX_CONTROLLER_TOKEN: throwaway() });
  const computers = new KubernetesComputerHost({
    kube: input.kube,
    masterSecret: config.masterSecret,
    spec: config.box,
    ...(input.wakeTimeoutMs ? { wakeTimeoutMs: input.wakeTimeoutMs } : {}),
    ...(input.pollMs ? { pollMs: input.pollMs } : {}),
  });
  // O que sobrou de uma conferencia interrompida sai antes: o volume antigo guardaria o tamanho e a classe antigos.
  await computers.delete(userId);
  if (operation === "create") await computers.wake(userId);
  return userBoxId(userId);
}
