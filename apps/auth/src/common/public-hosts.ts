/**
 * Os nomes por que o auth responde em producao (ADR 0083): os publicos, de `AUTH_PUBLIC_HOSTS`, os do Service dele no
 * cluster e a propria maquina. O `Host` e conferido sem a porta.
 */

/** O Service `auth` do namespace `braid` (`ops/production/apps.template.yaml`), nas formas que o DNS do cluster resolve. */
const CLUSTER_HOSTS = ["auth", "auth.braid", "auth.braid.svc", "auth.braid.svc.cluster.local"];
/** A propria maquina: nenhum nome de fora chega aqui escrito assim. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const HOST_HEADER = /^([a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])\.?(?::\d{1,5})?$/i;

/** O nome de um `Host`, sem porta, maiusculas nem ponto final; `null` para o que nao e um nome. */
function hostNameOf(header: string | undefined): string | null {
  return HOST_HEADER.exec(header ?? "")?.[1]?.toLowerCase() ?? null;
}

export type AcceptsHost = (header: string | undefined) => boolean;

/** Sem lista de nomes publicos (fora de producao), qualquer `Host` vale. */
export function hostFilter(publicHosts: readonly string[] | undefined): AcceptsHost {
  if (!publicHosts) return () => true;
  const accepted = new Set([...publicHosts, ...CLUSTER_HOSTS, ...LOOPBACK_HOSTS]);
  return (header) => {
    const name = hostNameOf(header);
    return name !== null && accepted.has(name);
  };
}

/** `AUTH_PUBLIC_HOSTS`: nomes sem porta, separados por virgula; `null` quando algum item nao e um nome. */
function configuredHosts(list: string | undefined): string[] | null {
  const entries = (list ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  return entries.length > 0 && entries.every((entry) => hostNameOf(entry) === entry) ? entries : null;
}

/**
 * A lista que vale em producao. Sem `AUTH_PUBLIC_HOSTS` o auth nao cai nem deixa de atender o login: usa `auth.` e `api.`
 * do dominio em que o web mora (os nomes dos Ingress) e, se o web nao mora em `web.<dominio>`, atende qualquer nome. Os
 * dois casos saem com o aviso que o processo registra ao subir.
 */
export function publicHostsOf(list: string | undefined, webAppUrl: URL): { publicHosts?: string[]; warning?: string } {
  const configured = configuredHosts(list);
  if (configured) return { publicHosts: configured };
  const problem = list === undefined ? "AUTH_PUBLIC_HOSTS ausente" : "AUTH_PUBLIC_HOSTS invalida";
  const domain = /^web\.(.+\..+)$/.exec(webAppUrl.hostname)?.[1];
  if (!domain) return { warning: `${problem}: o auth atende por qualquer nome. Configure os nomes publicos dele.` };
  const publicHosts = [`auth.${domain}`, `api.${domain}`];
  return { publicHosts, warning: `${problem}: valem os nomes do dominio do web (${publicHosts.join(", ")}). Configure os nomes publicos dele.` };
}
