import type { ArtifactDto } from "@repo/contracts";
import type { AgentStatus } from "@/lib/tasks/agent-card";
import { workoutClock, workoutKilometres, workoutPaceSeconds } from "@repo/generative-ui/view";
import { whenLabel } from "@/lib/notes/notes-model";
import { visibleRowTags } from "@/lib/tasks/card-text";
import { formatDecimal, formatMinutes } from "@repo/generative-ui/view";

/**
 * O que a linha da lista de Artefatos mostra. Funções puras, sem rede: quem chama passa o `now`. Ficam fora do
 * componente para que o Android copie a regra, linha a linha.
 */

/** Um trecho do apoio (a terceira linha). `mono` é número ou código, `fill` ocupa o que sobra e corta, `alert` é um aviso. */
export interface ArtifactRowPart {
  text: string;
  style?: "mono" | "fill" | "alert";
}

export interface ArtifactRowFacts {
  /** O quando da segunda linha: "Hoje, 09:00". */
  updated: string;
  /** O apoio do tipo, sem o quando: a terceira linha. Vazio quando o tipo não tem o que dizer. */
  support: ArtifactRowPart[];
  tags: string[];
  /** O número do tipo no começo da terceira linha: calorias da refeição, duração do treino. */
  figure: string | null;
  /** Enquanto o agente calcula a refeição ou quando o cálculo falhou: o ícone antes do nome do tipo. */
  agentStatus: AgentStatus | null;
}

export const MISSING_AGENT_FILE_LINE = "O arquivo não está mais na pasta.";

/** "Hoje, 09:00", "Ontem, 21:12" ou "11 set., 09:00": o rótulo das telas de nota, com a inicial maiúscula. */
function updatedLabel(artifact: ArtifactDto, now: Date): string {
  const label = whenLabel(artifact.updatedAt, now);
  return label.charAt(0).toLocaleUpperCase("pt-BR") + label.slice(1);
}

/**
 * A primeira linha com texto, sem os marcadores do markdown no começo (`#`, `>`, `-`, `*`): o começo do conteúdo para a
 * terceira linha. Vazio quando não há texto.
 */
export function firstTextLine(body: string): string {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/^[ \t#>*-]+/, "").trim();
    if (line) return line;
  }
  return "";
}

const fill = (text: string): ArtifactRowPart[] => (text ? [{ text, style: "fill" }] : []);

/** O quando, o apoio, as tags e a ponta do tipo de um artefato na lista. */
export function artifactRowFacts(artifact: ArtifactDto, now: Date): ArtifactRowFacts {
  const plain: ArtifactRowFacts = { updated: updatedLabel(artifact, now), support: [], tags: artifact.tags, figure: null, agentStatus: null };
  switch (artifact.type) {
    case "text":
    case "news":
    case "email_summary":
    case "whatsapp_summary":
    case "youtube_transcript":
    case "web_page":
    case "router":
      return { ...plain, support: fill(firstTextLine(artifact.data.body)) };
    case "food": {
      const status = artifact.data.generation?.status;
      const support = fill(firstTextLine(artifact.data.description));
      if (status === "pending") return { ...plain, support, agentStatus: "running" };
      if (status === "failed") return { ...plain, support, agentStatus: "failed" };
      const kcal = Math.round(artifact.data.totals.totalCaloriesKcal);
      return { ...plain, support, figure: kcal > 0 ? `${formatDecimal(kcal)} kcal` : null };
    }
    case "sleep": {
      // A terceira linha leva a duração, a pontuação e o sono profundo ("3 h 15 · Pontuação 41 · 48 min profundo"), este
      // só quando informado e maior que zero.
      const slept: ArtifactRowPart[] = artifact.data.trackedSleepTime > 0 ? [{ text: formatMinutes(artifact.data.trackedSleepTime), style: "mono" }] : [];
      const deep = artifact.data.deepMinutes;
      const deepPart: ArtifactRowPart[] = deep !== undefined && deep > 0 ? [{ text: `${formatMinutes(deep)} profundo` }] : [];
      return { ...plain, support: [...slept, { text: `Pontuação ${formatDecimal(artifact.data.score)}` }, ...deepPart] };
    }
    case "training": {
      const names = [...new Set(artifact.data.workouts.map((workout) => workout.workoutName))].join(", ");
      const minutes = artifact.data.workouts.reduce((sum, workout) => sum + workout.duration, 0);
      return { ...plain, support: fill(names), figure: minutes > 0 ? formatMinutes(minutes) : null };
    }
    case "walking_running":
    case "treadmill":
    case "free_training": {
      // Com distância, a linha leva os km e o ritmo; sem ela, a duração e a frequência média.
      const distance = artifact.type === "free_training" ? undefined : artifact.data.distanceMeters;
      if (distance && distance > 0) {
        const pace = workoutPaceSeconds(distance, artifact.data.durationSeconds);
        const support: ArtifactRowPart[] = [{ text: `${workoutKilometres(distance)} km`, style: "mono" }];
        return { ...plain, support: pace === null ? support : [...support, { text: `${workoutClock(pace)} /km` }] };
      }
      const minutes = Math.round(artifact.data.durationSeconds / 60);
      const heart = artifact.data.avgHeartRateBpm;
      const support: ArtifactRowPart[] = [{ text: formatMinutes(minutes), style: "mono" }];
      return { ...plain, support: heart === undefined ? support : [...support, { text: `FC média ${formatDecimal(Math.round(heart))}` }] };
    }
    case "workout":
      return { ...plain, support: [{ text: artifact.data.category, style: "mono" }], tags: [] };
    case "skill":
    case "agent": {
      if (artifact.data.missing) return { ...plain, support: [{ text: MISSING_AGENT_FILE_LINE, style: "alert" }], tags: [] };
      return { ...plain, support: fill(artifact.data.description?.trim() ?? ""), tags: [] };
    }
    default:
      return plain;
  }
}

/** O que a linha desenha a partir de [ArtifactRowFacts]: o quando, a terceira linha e as tags que cabem. */
export interface ArtifactRowLayout {
  updated: string;
  /** O número do tipo, que abre a terceira linha na cor do texto. */
  figure: string | null;
  /** O apoio, com " · " entre os trechos; vazio quando não há. */
  description: string;
  /** O apoio é um aviso (arquivo sumido): sai na cor de alerta. */
  alert: boolean;
  /** As três primeiras tags; o resto conta em `hiddenTags`. */
  tags: string[];
  hiddenTags: number;
  agentStatus: AgentStatus | null;
}

const ROW_TAG_LIMIT = 3;

export function artifactRowLayout(facts: ArtifactRowFacts): ArtifactRowLayout {
  const { visible, hidden } = visibleRowTags(facts.tags, ROW_TAG_LIMIT);
  return {
    updated: facts.updated,
    figure: facts.figure,
    description: facts.support.map((part) => part.text).join(" · "),
    alert: facts.support.some((part) => part.style === "alert"),
    tags: visible,
    hiddenTags: hidden,
    agentStatus: facts.agentStatus,
  };
}
