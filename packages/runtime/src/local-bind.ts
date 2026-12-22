/**
 * Onde a API e o MCP podem escutar (#470). Eles confiam na identidade que o auth manda e nao tem segredo para conferir quem chama:
 * no cluster a regra de rede deixa chegar so o pod do auth, e fora dele so a propria maquina alcanca a porta. Um bind em outra
 * interface (`0.0.0.0`, o IP da rede local) abriria a API a quem forjasse o cabecalho de identidade. O celular entra sempre pelo
 * auth. Sem dependencia: o MCP o importa por `@repo/runtime/local-bind`.
 */

const LOOPBACK = /^(127(\.\d{1,3}){3}|::1|localhost)$/;

/** Os pods do Kubernetes sempre recebem esta variavel do proprio cluster. */
const CLUSTER_SIGNAL = "KUBERNETES_SERVICE_HOST";

/** Lanca, dizendo a variavel e o que fazer, quando `host` abre a porta alem da maquina e o processo nao roda no cluster. */
export function assertLocalBind(
  name: string,
  host: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (LOOPBACK.test(host) || env[CLUSTER_SIGNAL]) return;
  throw new Error(
    `${name}=${host}: fora do cluster este servico so escuta na propria maquina (127.0.0.1). Quem chega de fora entra pelo auth.`,
  );
}
