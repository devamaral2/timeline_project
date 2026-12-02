/**
 * Fixtures da Linha Pura que o Android consome: os matizes e as cores resolvidas
 * dos dez tipos de agente, a duração de execução, o quando compacto e a
 * partição de tags da 2ª linha. Os testes JVM conferem que as funções Kotlin
 * devolvem exatamente o que o web devolve.
 */
import { taskCardSchema } from "../../../packages/contracts/src/schemas";
import { AGENT_KIND_HUE, agentKindColors, type AgentKind, darkTheme, lightTheme } from "../../../packages/theme/src/index";
import { cardRunDurationLabel, cardWhenCompactLabel } from "../../../apps/web/src/lib/tasks/card-text";
import { toArgb } from "../generate-theme";
import { PERSONAL_PROJECT } from "./project";

type CardInput = Record<string, unknown> & { id: string; name: string };

function card(input: CardInput) {
  return taskCardSchema.parse({
    actor: "human",
    kind: "common",
    priority: "medium",
    description: "",
    project: PERSONAL_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    ...input,
  });
}

/** 14 de setembro de 2026, 10:00 em São Paulo. */
const NOW = new Date("2026-09-14T10:00:00-03:00");

const kinds = Object.keys(AGENT_KIND_HUE) as AgentKind[];

function agentColors(theme: typeof lightTheme): Record<string, string> {
  return Object.fromEntries(kinds.map((kind) => [kind, toArgb(agentKindColors(kind, theme).color)]));
}

function caseOf(name: string, input: CardInput): { name: string; card: unknown; now: string; label: string | null } {
  const parsed = card(input);
  return { name, card: parsed, now: NOW.toISOString(), label: cardRunDurationLabel(parsed, NOW) };
}

function compactOf(name: string, input: CardInput): { name: string; card: unknown; now: string; label: string } {
  const parsed = card(input);
  return { name, card: parsed, now: NOW.toISOString(), label: cardWhenCompactLabel(parsed, NOW) };
}

export function taskRowFixtures() {
  return {
    "task-row": {
      agentKindHue: AGENT_KIND_HUE,
      agentKindColors: { light: agentColors(lightTheme), dark: agentColors(darkTheme) },
      kindLightness: { light: lightTheme.kind.lightness, dark: darkTheme.kind.lightness },
      kindChroma: { light: lightTheme.kind.chroma, dark: darkTheme.kind.chroma },
      runDurations: [
        caseOf("running with seconds", { id: "run-1", name: "Pesquisar voos", actor: "agent", kind: "request", status: "running", startedAt: "2026-09-14T09:58:20-03:00" }),
        caseOf("starting with whole minutes", { id: "run-2", name: "Montar relatório", actor: "agent", kind: "build_request", status: "starting", startedAt: "2026-09-14T09:42:00-03:00" }),
        caseOf("running over an hour", { id: "run-3", name: "Transcrever vídeo", actor: "agent", kind: "save_content_with_transcription", status: "running", startedAt: "2026-09-14T08:55:00-03:00" }),
        caseOf("finished", { id: "run-4", name: "Revisar proposta", actor: "agent", kind: "review_request", status: "completed", startedAt: "2026-09-14T09:58:20-03:00", finishedAt: "2026-09-14T10:00:00-03:00" }),
        caseOf("queued has no run duration", { id: "run-5", name: "Na fila", actor: "agent", kind: "request", status: "queued", startedAt: "2026-09-14T09:58:20-03:00" }),
        caseOf("human task has no run duration", { id: "run-6", name: "Pagar conta", status: "todo", startedAt: "2026-09-14T09:00:00-03:00" }),
      ],
      compactWhen: [
        compactOf("today with time", { id: "when-1", name: "Hoje com hora", status: "todo", startedAt: "2026-09-14T09:00:00-03:00" }),
        compactOf("yesterday", { id: "when-2", name: "Ontem", status: "todo", startedAt: "2026-09-13T09:00:00-03:00" }),
        compactOf("older overdue", { id: "when-3", name: "Vencida", status: "todo", startedAt: "2026-09-11T00:00:00-03:00" }),
        compactOf("far date", { id: "when-4", name: "Longe", status: "todo", startedAt: "2026-09-28T09:00:00-03:00" }),
        compactOf("day without time", { id: "when-5", name: "Dia inteiro", status: "todo", startedAt: "2026-09-14T00:00:00-03:00" }),
        compactOf("agent running minutes", { id: "when-6", name: "Agente há 12m", actor: "agent", kind: "request", status: "running", startedAt: "2026-09-14T09:48:00-03:00" }),
        compactOf("agent running hours", { id: "when-7", name: "Agente há 3h", actor: "agent", kind: "request", status: "running", startedAt: "2026-09-14T07:00:00-03:00" }),
        compactOf("agent running days", { id: "when-8", name: "Agente há 3d", actor: "agent", kind: "request", status: "running", startedAt: "2026-09-11T10:00:00-03:00" }),
        compactOf("long running deadline", { id: "when-9", name: "Projeto longo", longRunning: true, estimatedFinishAt: "2026-09-30T00:00:00-03:00" }),
        compactOf("no date", { id: "when-10", name: "Sem data", status: "toDefine" }),
      ],
      tagPartitions: [
        { name: "none", tags: [] as string[], limit: 3, visible: [] as string[], hidden: 0 },
        { name: "all fit", tags: ["casa", "leitura"], limit: 3, visible: ["casa", "leitura"], hidden: 0 },
        { name: "overflow", tags: ["casa", "leitura", "whatsapp", "viagem", "foco"], limit: 3, visible: ["casa", "leitura", "whatsapp"], hidden: 2 },
        { name: "exactly the limit", tags: ["casa", "leitura", "whatsapp"], limit: 3, visible: ["casa", "leitura", "whatsapp"], hidden: 0 },
      ],
    },
  };
}
