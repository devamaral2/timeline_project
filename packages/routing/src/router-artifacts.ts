import { ASK_LABEL, ASK_SYSTEM_PROMPT, ROUTER_LABELS, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG, SENSITIVE_LABEL } from "./config";

/** O texto de um artefato `router` do dono, escrito a partir dos mesmos parametros que o Roteador usa. */
export interface RouterArtifactSpec {
  name: string;
  /** Os nomes que o mesmo artefato ja teve: quem o grava atualiza o que achar com um deles, em vez de criar outro. */
  previousNames?: string[];
  body: string;
  tags: string[];
}

function labelLine(label: string, meaning: (typeof ROUTER_LABELS)[keyof typeof ROUTER_LABELS]): string {
  if ("sensitive" in meaning) return `- **${label}**: dado sensível no pedido; a execução falha com \`sensitive_data\``;
  if (meaning.destination !== "agent") return `- **${label}**: destino \`${meaning.destination}\``;
  return `- **${label}**: a Conversa responde, com o app e a internet`;
}

/** Os rotulos que mudam por pedido. */
const AGENT_LINE = "- **agente_1**, **agente_2**...: um por agente da pessoa que recebe pedidos; ele responde, com o acesso dele";
const ASK_LINE = `- **${ASK_LABEL}**: o Roteador pergunta à pessoa o que fazer, com duas ou três opções; só quando há agentes e nunca duas vezes seguidas`;

/**
 * O artefato `router` do Roteador: os rotulos, o que cada um faz e o texto de sistema. So
 * monta o texto; quem o grava e mantem em dia (a API, com o repositorio de artefatos do dominio) nao e este pacote.
 */
export function routerArtifacts(): RouterArtifactSpec[] {
  return [
    {
      name: "Roteador · Despacho",
      previousNames: ["Bonsai · Despacho"],
      tags: ["roteador", "despacho"],
      body: [
        "# Roteador · Despacho",
        `Uma chamada a um modelo barato na nuvem, sem ferramentas e sem raciocínio, com a resposta presa a um rótulo da lista. Antes dela, o sanitizador (\`@repo/sanitizer\`) já recusa o pedido com o valor de uma senha, PIN, código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF. \`${SENSITIVE_LABEL}\` vira erro; \`consulta\` e \`registro\` vão para o banco do app; o resto vai ao agente geral, como um agente da pessoa ou como a Conversa. Sem resposta (sem chave, fora do ar, prazo estourado ou resposta fora da lista), responde a Conversa, com o app e a internet e nunca com código.`,
        `- Prazo de cada tentativa: ${ROUTING_CONFIG.timeoutMs} ms, com uma nova tentativa`,
        "## Rótulos",
        [...Object.entries(ROUTER_LABELS).map(([label, meaning]) => labelLine(label, meaning)), AGENT_LINE, ASK_LINE].join("\n"),
        "## Texto de sistema",
        ROUTER_SYSTEM_PROMPT,
        "## Texto de sistema da pergunta",
        ASK_SYSTEM_PROMPT,
      ].join("\n\n"),
    },
  ];
}
