import { readFile } from "node:fs/promises";

/**
 * Como o worker se identifica na porta interna do auth (ADR 0069): a credencial de conta de servico, lida a cada pedido (o kubelet
 * troca o volume projetado sem reiniciar o processo). Sem arquivo (desenvolvimento), vale o chamador local do auth. E a unica
 * funcao que monta essa credencial: trocar o mecanismo (ticket 9/9) e trocar aqui.
 */
export async function workerAuthorization(credentialFile: string | undefined): Promise<Record<string, string>> {
  if (credentialFile === undefined) return {};
  const credential = (await readFile(credentialFile, "utf8")).trim();
  if (!credential) throw new Error("a credencial de servico do worker esta vazia");
  return { authorization: `Bearer ${credential}` };
}
