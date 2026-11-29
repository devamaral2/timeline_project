import { createHmac } from "node:crypto";

/** O MCP que as ferramentas `braid` do Hermes devem chamar neste pedido. */
export interface HermesMcpTarget {
  url: string;
  /** O `MCP_TOKEN`, o mesmo que o container do Hermes tem: assina a URL, e nunca viaja. */
  token: string;
}

/**
 * A linha que leva ao Hermes o MCP de quem fez o pedido (so em desenvolvimento, onde um Hermes serve varias
 * worktrees). Segue no fim da entrada, e o plugin `braid-mcp-por-requisicao` (ops/hermes/plugins) a le. A API de runs
 * do Hermes nao tem campo para isso. A assinatura impede que um texto qualquer (da pessoa, ou lido pelo agente)
 * mande o token do MCP para outro endereco. O formato e o mesmo do plugin: mude os dois juntos.
 */
export function hermesMcpMarker({ url, token }: HermesMcpTarget): string {
  return `<braid-mcp url="${url}" sig="${createHmac("sha256", token).update(url).digest("hex")}"/>`;
}
