import { ROUTER_LABELS, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG, SENSITIVE_LABEL } from "./config";
import { roleForTools } from "./role";

/** O texto de um artefato `router` do dono, escrito a partir dos mesmos parametros que a roteadora usa. */
export interface RouterArtifactSpec {
  name: string;
  body: string;
  tags: string[];
}

function labelLine(label: string, meaning: (typeof ROUTER_LABELS)[keyof typeof ROUTER_LABELS]): string {
  if ("sensitive" in meaning) return `- **${label}**: dado sensível no pedido; a execução falha com \`sensitive_data\``;
  if (meaning.destination !== "agent") return `- **${label}**: destino \`${meaning.destination}\``;
  return `- **${label}**: agente geral, ferramentas \`${meaning.tools}\`, papel \`${roleForTools(meaning.tools)}\``;
}

/**
 * O artefato `router` da roteadora de entrada (o Bonsai, ADR 0056): os rotulos, o que cada um faz e o texto de sistema. So
 * monta o texto; quem o grava e mantem em dia (a API, com o repositorio de artefatos do dominio) nao e este pacote.
 */
export function routerArtifacts(): RouterArtifactSpec[] {
  return [
    {
      name: "Bonsai · Despacho",
      tags: ["bonsai", "despacho"],
      body: [
        "# Bonsai · Despacho",
        `Uma chamada ao Bonsai 2 Ternary 9B, sem pensar, com a resposta presa a um rótulo. Antes dela, o sanitizador (\`@repo/sanitizer\`) já recusa o pedido com o valor de uma senha, PIN, código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF. \`${SENSITIVE_LABEL}\` vira erro; \`consulta\` e \`registro\` vão ao caminho rápido do banco; o resto vai ao agente geral com as ferramentas escolhidas. Com o Bonsai fora do ar, o pedido vai ao agente geral como researcher.`,
        `- Timeout: ${ROUTING_CONFIG.timeoutMs} ms`,
        "## Rótulos",
        Object.entries(ROUTER_LABELS)
          .map(([label, meaning]) => labelLine(label, meaning))
          .join("\n"),
        "## Texto de sistema",
        ROUTER_SYSTEM_PROMPT,
      ].join("\n\n"),
    },
  ];
}
