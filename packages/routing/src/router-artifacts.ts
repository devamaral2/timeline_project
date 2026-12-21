import { ROUTER_LABELS, ROUTER_SYSTEM_PROMPT, ROUTING_CONFIG, SENSITIVE_LABEL } from "./config";
import { roleForTools } from "./role";

/** O texto de um artefato `router` do dono, escrito a partir dos mesmos parametros que a roteadora usa. */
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
  return `- **${label}**: agente geral, ferramentas \`${meaning.tools}\`, papel \`${roleForTools(meaning.tools)}\``;
}

/**
 * O artefato `router` da roteadora de entrada: os rotulos, o que cada um faz e o texto de sistema. So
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
        `Uma chamada a um modelo barato na nuvem, sem ferramentas e sem raciocínio, com a resposta presa a um rótulo da lista. Antes dela, o sanitizador (\`@repo/sanitizer\`) já recusa o pedido com o valor de uma senha, PIN, código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF. \`${SENSITIVE_LABEL}\` vira erro; \`consulta\` e \`registro\` vão para o banco do app; o resto vai ao agente geral com as ferramentas escolhidas. Sem resposta (sem chave, fora do ar, prazo estourado ou resposta fora da lista), o pedido vai ao agente geral como researcher.`,
        `- Prazo de cada tentativa: ${ROUTING_CONFIG.timeoutMs} ms, com uma nova tentativa`,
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
