import { allowedDestinations, type FilterProxy, parseAllowedHosts, startFilterProxy } from "@repo/runtime/filter-proxy";
import { z } from "zod";

/**
 * O proxy de saida dos boxes (ADR 0084): o unico lugar que um box alcanca na rede. Roda em pod proprio, no namespace dos boxes,
 * com a imagem do controlador e sem credencial nenhuma; a politica de rede e que prende o box a ele. So aceita `CONNECT` na porta
 * 443 para os nomes de `EGRESS_ALLOWED_HOSTS`, resolve o nome uma vez, recusa endereco interno e disca o que conferiu
 * (`@repo/runtime/filter-proxy`).
 */

/** Onde o dono muda a lista: vai escrito na recusa. */
const LIST_SETTING = "EGRESS_ALLOWED_HOSTS em ops/production/box-controller.yaml";

const schema = z.object({
  EGRESS_PROXY_PORT: z.coerce.number().int().nonnegative().default(3128),
  EGRESS_PROXY_HOST: z.string().min(1).default("127.0.0.1"),
  EGRESS_ALLOWED_HOSTS: z.string(),
});

export interface EgressProxyConfig {
  port: number;
  host: string;
  allow: string[];
}

export function readEgressConfig(source: Readonly<Record<string, string | undefined>> = process.env): EgressProxyConfig {
  const invalid = (variables: string) => new Error(`Invalid egress proxy configuration: ${variables}`);
  const parsed = schema.safeParse(source);
  if (!parsed.success) throw invalid(parsed.error.issues.map((issue) => issue.path.join(".")).join(", "));
  let allow: string[];
  try {
    allow = parseAllowedHosts(parsed.data.EGRESS_ALLOWED_HOSTS);
  } catch (error) {
    throw invalid(`EGRESS_ALLOWED_HOSTS (${error instanceof Error ? error.message : String(error)})`);
  }
  return { port: parsed.data.EGRESS_PROXY_PORT, host: parsed.data.EGRESS_PROXY_HOST, allow };
}

export type EgressProxy = FilterProxy;

export function startEgressProxy(config: EgressProxyConfig, log: (message: string) => void = console.log): Promise<EgressProxy> {
  return startFilterProxy({
    host: config.host,
    port: config.port,
    policy: allowedDestinations({ allow: config.allow, where: LIST_SETTING }),
    onRefused: ({ host, port }, reason) => log(`[egress-proxy] recusado ${host}:${port} (${reason})`),
  });
}
