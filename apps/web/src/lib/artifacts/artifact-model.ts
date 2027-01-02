import type { ArtifactType, CustomArtifactTypeRef } from "@repo/contracts";

/**
 * O que a lista de Notas decide a partir dos artefatos: o rótulo de cada tipo,
 * a ordem dos tipos, o tipo visual (ícone e cor) e as opções de filtro. Fica
 * fora do componente para que o Android copie a regra, linha a linha.
 */

export const ARTIFACT_TYPE_ORDER: readonly ArtifactType[] = [
  "text",
  "news",
  "email_summary",
  "whatsapp_summary",
  "youtube_transcript",
  "web_page",
  "food",
  "sleep",
  "training",
  "walking_running",
  "treadmill",
  "free_training",
  "workout",
  "custom",
  "skill",
  "agent",
  "router",
];

const TYPE_LABELS: Record<ArtifactType, string> = {
  text: "Nota",
  news: "Notícias",
  email_summary: "Resumo de e-mail",
  whatsapp_summary: "Resumo de WhatsApp",
  youtube_transcript: "Transcrição",
  web_page: "Página",
  food: "Refeição",
  sleep: "Sono",
  training: "Treino",
  walking_running: "Caminhada ou corrida",
  treadmill: "Esteira",
  free_training: "Treino livre",
  workout: "Exercício",
  custom: "Registro",
  skill: "Skill",
  agent: "Agente",
  router: "Roteador",
};

/** O que diz o tipo de um artefato: o registro de um tipo da pessoa (ADR 0074) leva o nome, o ícone e a cor dele. */
export interface ArtifactKind {
  type: string;
  customType?: CustomArtifactTypeRef;
}

export function artifactTypeLabel(type: ArtifactType): string {
  return TYPE_LABELS[type];
}

/**
 * O matiz de cada tipo de artefato, na mesma regra das tags e dos tipos de
 * tarefa de agente: luminosidade e croma vêm do tema, só o matiz muda. Os tipos
 * que a exploração antecipa (imagem, vídeo, áudio, PDF e código)
 * já estão aqui para quando o domínio passar a gravá-los; o que não estiver cai
 * na cápsula neutra.
 */
const TYPE_HUES: Record<string, number> = {
  text: 187.8,
  image: 198,
  video: 22,
  audio: 342,
  pdf: 10,
  web_page: 170,
  code: 230,
  news: 212,
  email_summary: 38,
  whatsapp_summary: 152,
  youtube_transcript: 14,
  food: 72,
  sleep: 287.8,
  training: 134.8,
  walking_running: 118,
  treadmill: 232.5,
  free_training: 52,
  workout: 205,
  skill: 265,
  agent: 318,
  router: 252,
};

/** O matiz do tipo; `null` quando o app não conhece o tipo, para a cápsula sair neutra. */
export function artifactTypeHue({ type, customType }: ArtifactKind): number | null {
  return customType?.hue ?? TYPE_HUES[type] ?? null;
}

/** O nome do tipo para a cápsula; o tipo desconhecido vira "Artefato" em vez de derrubar a lista. */
export function artifactTypeName({ type, customType }: ArtifactKind): string {
  return customType?.name ?? TYPE_LABELS[type as ArtifactType] ?? "Artefato";
}

/**
 * O tipo que escolhe o ícone da folha: a refeição usa o da tarefa de refeição (`meal`), o treino e o sono os das
 * tarefas de mesmo nome. O exercício tem desenho próprio, diferente do treino. O tipo da pessoa vira `custom:<ícone>`.
 */
export function artifactVisualType({ type, customType }: ArtifactKind): string {
  if (customType) return `custom:${customType.icon}`;
  if (type === "food") return "meal";
  return type;
}

/** Os arquivos do Hermes (skill, agente e roteador) são as notas "de agentes"; as demais são as da pessoa. */
const AGENT_TYPES: ReadonlySet<ArtifactType> = new Set<ArtifactType>(["skill", "agent", "router"]);

/** De quem é a nota, para as listas Todos, Você e Agentes do menu da barra inferior. */
export function artifactActor(type: ArtifactType): "human" | "agent" {
  return AGENT_TYPES.has(type) ? "agent" : "human";
}

/** "0 artefatos", "1 artefato", "3 artefatos": a contagem do topo da lista, como o "N tarefas para agora" de Tarefas. */
export function artifactCountLabel(count: number): string {
  return `${count} ${count === 1 ? "artefato" : "artefatos"}`;
}
