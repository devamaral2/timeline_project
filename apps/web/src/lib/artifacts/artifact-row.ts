import type { ArtifactDto } from "@repo/contracts";
import type { AgentStatus } from "@/lib/tasks/agent-card";
import { workoutClock, workoutKilometres, workoutPaceSeconds } from "@/lib/artifacts/workout-session";
import { whenLabel } from "@/lib/notes/notes-model";
import { visibleRowTags } from "@/lib/tasks/card-text";
import { formatDecimal, formatMinutes } from "@/lib/tasks/task-detail-format";

/**
 * O que a linha da lista de Artefatos mostra. Funções puras, sem rede: quem chama passa o `now`. Ficam fora do
 * componente para que o Android copie a regra, linha a linha.
 */

/** Um trecho da linha de apoio. `mono` é número ou código, `fill` ocupa o que sobra e corta, `alert` é um aviso. */
export interface ArtifactRowPart {
  text: string;
  style?: "mono" | "fill" | "alert";
}

export interface ArtifactRowFacts {
  support: ArtifactRowPart[];
  tags: string[];
  /** O número do tipo na ponta direita: calorias da refeição, duração do treino. */
  figure: string | null;
  /** No lugar do número, enquanto o agente calcula a refeição ou quando o cálculo falhou. */
  agentStatus: AgentStatus | null;
}

export const MISSING_AGENT_FILE_LINE = "O arquivo não está mais na pasta.";

/** "Hoje, 09:00", "Ontem, 21:12" ou "11 set., 09:00": o rótulo das telas de nota, com a inicial maiúscula. */
function updatedLabel(artifact: ArtifactDto, now: Date): string {
  const label = whenLabel(artifact.updatedAt, now);
  return label.charAt(0).toLocaleUpperCase("pt-BR") + label.slice(1);
}

/** A linha de apoio, as tags e a ponta direita de um artefato na lista. */
export function artifactRowFacts(artifact: ArtifactDto, now: Date): ArtifactRowFacts {
  const when: ArtifactRowPart = { text: updatedLabel(artifact, now) };
  const plain: ArtifactRowFacts = { support: [when], tags: artifact.tags, figure: null, agentStatus: null };
  switch (artifact.type) {
    case "food": {
      const status = artifact.data.generation?.status;
      if (status === "pending") return { ...plain, agentStatus: "running" };
      if (status === "failed") return { ...plain, agentStatus: "failed" };
      const kcal = Math.round(artifact.data.totals.totalCaloriesKcal);
      return { ...plain, figure: kcal > 0 ? `${formatDecimal(kcal)} kcal` : null };
    }
    case "sleep": {
      // O título do sono já é longo: a linha leva a duração (na ponta direita) e, na segunda linha, a pontuação e o sono
      // profundo ("Pontuação 41 · 48 min profundo"), este só quando informado e maior que zero.
      const slept: ArtifactRowPart[] = artifact.data.trackedSleepTime > 0 ? [{ text: formatMinutes(artifact.data.trackedSleepTime), style: "mono" }] : [];
      const deep = artifact.data.deepMinutes;
      const deepPart: ArtifactRowPart[] = deep !== undefined && deep > 0 ? [{ text: `${formatMinutes(deep)} profundo` }] : [];
      return { ...plain, support: [...slept, { text: `Pontuação ${formatDecimal(artifact.data.score)}` }, ...deepPart] };
    }
    case "training": {
      const names = [...new Set(artifact.data.workouts.map((workout) => workout.workoutName))].join(", ");
      const minutes = artifact.data.workouts.reduce((sum, workout) => sum + workout.duration, 0);
      return {
        ...plain,
        support: names ? [when, { text: names, style: "fill" }] : [when],
        figure: minutes > 0 ? formatMinutes(minutes) : null,
      };
    }
    case "walking_running":
    case "treadmill":
    case "free_training": {
      // Com distância, a linha leva os km e, na segunda linha, o ritmo; sem ela, a duração e a frequência média.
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
      const description = artifact.data.description?.trim();
      return { ...plain, support: [description ? { text: description, style: "fill" } : when], tags: [] };
    }
    default:
      return plain;
  }
}

/** O que a linha desenha a partir de [ArtifactRowFacts]: a ponta direita, a segunda linha e as tags que cabem. */
export interface ArtifactRowLayout {
  /** O número do tipo ou, sem ele, o primeiro trecho do apoio (o quando, na maioria). */
  rightMeta: string | null;
  /** `rightMeta` é o número do tipo, que sai na cor do texto. */
  figure: boolean;
  /** O resto do apoio, com " · " entre os trechos; vazio quando não sobra nada. */
  secondLine: string;
  /** As três primeiras tags; o resto conta em `hiddenTags`. */
  tags: string[];
  hiddenTags: number;
  agentStatus: AgentStatus | null;
}

const ROW_TAG_LIMIT = 3;

export function artifactRowLayout(facts: ArtifactRowFacts): ArtifactRowLayout {
  const { visible, hidden } = visibleRowTags(facts.tags, ROW_TAG_LIMIT);
  const rest = facts.figure ? facts.support : facts.support.slice(1);
  return {
    rightMeta: facts.figure ?? facts.support[0]?.text ?? null,
    figure: facts.figure !== null,
    secondLine: rest.map((part) => part.text).join(" · "),
    tags: visible,
    hiddenTags: hidden,
    agentStatus: facts.agentStatus,
  };
}
