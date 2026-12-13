import { QUESTION_NAMES, ROUTING_CONFIG } from "./config";

/** O texto de um artefato `router` do dono, escrito a partir dos mesmos parametros que a roteadora usa. */
export interface RouterArtifactSpec {
  name: string;
  body: string;
  tags: string[];
}

const bullets = (record: Record<string, string>) =>
  Object.entries(record)
    .map(([key, text]) => `- **${key}**: ${text}`)
    .join("\n");

/**
 * O artefato `router` da roteadora de entrada: as perguntas que escolhem o destino do pedido e a certeza minima. So
 * monta o texto; quem o grava e mantem em dia (o worker, com o repositorio de artefatos do dominio) nao e este pacote.
 */
export function routerArtifacts(): RouterArtifactSpec[] {
  const questions = QUESTION_NAMES.map((name) => {
    const question = ROUTING_CONFIG.questions[name];
    return `### \`${name}\`\n\n${question.instructions}\n\n${bullets(question.criteria)}`;
  }).join("\n\n");
  return [
    {
      name: "JEV · Despacho",
      tags: ["jev", "despacho"],
      body: [
        "# JEV · Despacho",
        "Uma chamada com três perguntas de sim ou não, respondidas pelo modelo com a probabilidade de cada escolha. Um único `yes` certo escolhe o destino: `query` vai ao agente de consulta ao banco, `write` ao agente de criação e atualização de entidades e `config` ao modo modelo. Sem nenhum `yes`, com um `yes` incerto, com mais de um ou com a roteadora fora do ar, o pedido vai ao agente geral.",
        `- Timeout: ${ROUTING_CONFIG.timeoutMs} ms\n- Certeza mínima: ${ROUTING_CONFIG.minCertainty}`,
        "## Perguntas",
        questions,
      ].join("\n\n"),
    },
  ];
}
