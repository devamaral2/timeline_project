import type {
  ArtifactDto,
  ArtifactTaskLinkDto,
  ArtifactView,
  CustomArtifactDefinition,
  FreeTrainingData,
  SavedContentMetadata,
  SleepData,
  SleepPreviousNight,
  TrainingData,
  TreadmillData,
  ViewAmount,
  ViewBlock,
  ViewColor,
  WalkingRunningData,
  WorkoutSnapshot,
} from "@repo/contracts";
import type { WorkoutSessionArtifactType } from "@repo/contracts/artifact-types";
import { customArtifactView } from "./custom-view";
import { dateLineOf, durationAmount, formatDecimal, formatMinutes, formatPace, groupSetsByExercise, minutesBetween, pluralize } from "./format";
import { mealBlocks } from "./meal-view";
import { sleepComparisonOf, sleepNightOf, type SleepStageKey } from "./sleep-night";
import { WORKOUT_ROUTE_BOX, workoutViewOf } from "./workout-session";

export { recipeBlocks } from "./meal-view";

/** O matiz do trajeto e das barras de cada treino do relogio. */
const WORKOUT_HUES: Record<WorkoutSessionArtifactType, number> = { walking_running: 134.8, treadmill: 232.5, free_training: 38 };

/** Profundo na cor do sono, leve na rotina, REM na marca, acordado no aviso. */
const STAGE_COLORS: Record<SleepStageKey, ViewColor> = { deep: "sleep", light: "routine", rem: "brand", awake: "warning" };

/** Da zona mais leve a mais forte; o nome e o tempo vem escritos, a cor nunca e a unica pista. */
const ZONE_COLORS: readonly ViewColor[] = ["faint", "routine", "brand", "warning", "danger", "sleep"];

const section = (title: string, ...children: ViewBlock[]): ViewBlock => ({ type: "section", style: "rule", title, children });

/** A noite vive na tarefa a que pertence: o dia dela da o titulo da noite antiga, e a duracao na agenda vai no rodape. */
function agendaOf(tasks: readonly ArtifactTaskLinkDto[]): { title: string; minutes: number | null } | null {
  const task = tasks.find((link) => link.startedAt);
  if (!task?.startedAt) return null;
  return { title: dateLineOf(task.startedAt, task.estimatedFinishAt), minutes: task.estimatedFinishAt ? minutesBetween(task.startedAt, task.estimatedFinishAt) : null };
}

function sleepBlocks(data: SleepData, previous: SleepPreviousNight | null | undefined, tasks: readonly ArtifactTaskLinkDto[]): ViewBlock[] {
  const comparison = sleepComparisonOf(data, previous);
  const { stages, signals } = sleepNightOf(data);
  const agenda = agendaOf(tasks);
  const tracked = { label: "Tempo registrado", amount: durationAmount(data.trackedSleepTime), say: `Tempo registrado: ${formatMinutes(data.trackedSleepTime)}` };
  const blocks: ViewBlock[] = [];
  // A noite com data ou horarios tem o proprio titulo; so a antiga usa o dia da tarefa.
  if (comparison.title !== null) blocks.push({ type: "title", size: "md", text: comparison.title });
  else if (agenda) blocks.push({ type: "title", size: "lg", text: agenda.title });
  blocks.push(
    { type: "figures", size: "md", main: { label: "Pontuação do sono", amount: [{ value: String(data.score), unit: "de 100" }] }, side: tracked },
    { type: "progress", percent: Math.min(100, Math.max(0, data.score)), color: "sleep", say: `Pontuação do sono: ${data.score} de 100` },
  );
  if (stages.length > 0) {
    blocks.push(
      section("Estágios do sono", {
        type: "parts",
        layout: "rows",
        bar: "thin",
        items: stages.map((stage) => {
          const pill = comparison.stageDeltas.find((delta) => delta.key === stage.key)?.text;
          return { label: stage.label, weight: stage.minutes, color: STAGE_COLORS[stage.key], amount: [{ value: stage.duration }], share: `${stage.share}%`, ...(pill ? { pill } : {}) };
        }),
      }),
    );
  }
  if (signals.length > 0) {
    blocks.push(
      section("Sinais da noite", {
        type: "facts",
        items: signals.map((signal) => ({
          label: signal.name,
          value: signal.value,
          ...(signal.key === "restingHeartRate" && comparison.previousHeartRate ? { aside: comparison.previousHeartRate } : {}),
          ...(signal.key === "awakenings" && comparison.previousAwakenings ? { pill: comparison.previousAwakenings } : {}),
        })),
      }),
    );
  }
  if (comparison.sentence !== null) blocks.push({ type: "text", style: "foot", text: comparison.sentence });
  if (agenda && agenda.minutes !== null) {
    blocks.push({ type: "text", style: "foot", text: `Registrado pelo app de sono. Na agenda, a tarefa durou ${formatMinutes(agenda.minutes)}.` });
  }
  return blocks;
}

function workoutSummary(workout: WorkoutSnapshot): string {
  const parts = [formatMinutes(workout.duration)];
  if (workout.workoutCode === "walking" || workout.workoutCode === "treadmill" || workout.workoutCode === "running") {
    parts.push(`${formatDecimal(workout.distance)} km`, formatPace(workout.pace));
  } else if (workout.workoutCode === "weightlifting") {
    parts.push(pluralize(groupSetsByExercise(workout.sets).length, "exercício", "exercícios"), pluralize(workout.sets.length, "série", "séries"));
  }
  return parts.join(" · ");
}

function trainingBlocks(data: TrainingData): ViewBlock[] {
  const active = data.workouts.reduce((sum, workout) => sum + workout.duration, 0);
  const burned = data.caloriesBurned || data.workouts.reduce((sum, workout) => sum + workout.calories, 0);
  const kcal = (value: number): ViewAmount => [{ value: formatDecimal(value), unit: "kcal" }];
  const blocks: ViewBlock[] = [
    {
      type: "figures",
      size: "lg",
      main: { label: "Calorias gastas", amount: kcal(burned) },
      side: { label: "Tempo ativo", amount: durationAmount(active), say: `Tempo ativo: ${formatMinutes(active)}` },
    },
  ];
  if (data.workouts.length === 0) return blocks;
  blocks.push({
    type: "section",
    style: "list",
    title: "Treinos",
    count: data.workouts.length,
    children: [
      {
        type: "rows",
        size: "lg",
        items: data.workouts.map((workout) => {
          const sets = workout.workoutCode === "weightlifting" ? groupSetsByExercise(workout.sets) : [];
          return {
            title: workout.workoutName,
            note: workoutSummary(workout),
            amount: kcal(workout.calories),
            amountSay: `${formatDecimal(workout.calories)} quilocalorias gastas`,
            ...(sets.length > 0
              ? {
                  detail: sets.map((group) => ({
                    title: group.exercise,
                    note: pluralize(group.sets.length, "série", "séries"),
                    chips: group.sets.map((set) => `${set.repetitions} × ${formatDecimal(set.weight)} kg`),
                  })),
                }
              : {}),
          };
        }),
      },
    ],
  });
  return blocks;
}

/** O treino do relogio (ADR 0035): caminhada ou corrida, esteira e treino livre usam a mesma tela; muda o dado. */
function sessionBlocks(type: WorkoutSessionArtifactType, data: WalkingRunningData | TreadmillData | FreeTrainingData): ViewBlock[] {
  const view = workoutViewOf(type, data);
  const figure = ({ value, unit }: { value: string; unit?: string }): ViewAmount => [{ value, ...(unit ? { unit } : {}) }];
  const lead: ViewBlock[] = [
    { type: "title", size: "md", text: view.title },
    {
      type: "figures",
      size: "md",
      main: { label: view.headline.label, amount: figure(view.headline) },
      ...(view.side ? { side: { label: view.side.label, amount: figure(view.side) } } : {}),
    },
  ];
  if (view.stats.length > 0) lead.push({ type: "stats", items: view.stats.map(({ value, label }) => ({ value, label })) });

  const blocks: ViewBlock[] = [{ type: "group", children: lead }];
  if (view.route) {
    const { width, height } = WORKOUT_ROUTE_BOX;
    blocks.push(section("Trajeto", { type: "route", width, height, points: view.route.points, say: "Trajeto do GPS, da largada à chegada" }));
  }
  if (view.splits.length > 0) {
    blocks.push(
      section("Parciais", {
        type: "table",
        columns: [{ label: "Trecho" }, { label: "Ritmo", strong: true }, { label: "FC" }, { label: "kcal" }, { label: "Cad.", hint: "Cadência, passos por minuto" }],
        rows: view.splits.map((row) => ({ cells: [row.label, row.pace, row.heartRate, row.calories, row.cadence], bar: row.speed, ...(row.partial ? { faded: true } : {}) })),
      }),
    );
  }
  if (view.form.length > 0) {
    blocks.push(section("Forma da corrida", { type: "ranges", items: view.form.map(({ name, value, min, max, position }) => ({ label: name, value, min, max, position })) }));
  }
  if (view.zones.length > 0) {
    blocks.push(
      section("Zonas de FC", {
        type: "parts",
        layout: "rows",
        dense: true,
        bar: type === "free_training" ? "thick" : "thin",
        items: view.zones.map((zone) => ({
          label: zone.label,
          weight: zone.seconds,
          color: ZONE_COLORS[zone.zone - 1] ?? "faint",
          amount: [{ value: zone.time ?? "—" }],
          ...(zone.percent ? { share: zone.percent } : {}),
        })),
      }),
    );
  }
  if (view.signals.length > 0) {
    blocks.push(
      section("Sinais do treino", {
        type: "facts",
        dense: true,
        items: view.signals.map(({ name, value, aside }) => ({ label: name, value, ...(aside ? { aside, asideFirst: true } : {}) })),
      }),
    );
  }
  if (view.effect) {
    const children: ViewBlock[] = [];
    if (view.effect.rows.length > 0) {
      children.push({ type: "scale", max: 5, items: view.effect.rows.map(({ name, value, amount }) => ({ label: name, value, amount })) });
    }
    if (view.effect.load !== null) children.push({ type: "facts", dense: true, items: [{ label: "Carga do treino", value: view.effect.load }] });
    blocks.push(section("Efeito do treino", ...children));
  }
  return blocks;
}

/** Os metadados de uma pagina ou de um video guardado, que as telas poem acima do texto. Sem nenhum, nao ha o que mostrar. */
function savedContentView(metadata: SavedContentMetadata | undefined): ArtifactView | undefined {
  const items = [
    ...(metadata?.author ? [{ label: "Autor", value: metadata.author }] : []),
    ...(metadata?.publishedOn ? [{ label: "Publicado em", value: metadata.publishedOn.split("-").reverse().join("/") }] : []),
  ];
  const blocks: ViewBlock[] = [
    ...(items.length > 0 ? [{ type: "facts" as const, dense: true, items }] : []),
    ...(metadata?.summary ? [{ type: "section" as const, style: "sub" as const, title: "Resumo", children: [{ type: "text" as const, style: "body" as const, text: metadata.summary }] }] : []),
  ];
  return blocks.length > 0 ? { version: 1, spacing: "regular", blocks } : undefined;
}

/**
 * A tela do artefato (ADR 0074), a partir do que a leitura devolve. `undefined` nos tipos que nao sao um registro: os de
 * texto (markdown e fichas), os arquivos do agente e o exercicio do catalogo. `custom` pede a definicao do tipo.
 */
export function artifactViewOf(artifact: ArtifactDto, definition?: CustomArtifactDefinition): ArtifactView | undefined {
  switch (artifact.type) {
    case "food":
      return { version: 1, spacing: "regular", blocks: mealBlocks(artifact.data) };
    case "training":
      return { version: 1, spacing: "regular", blocks: trainingBlocks(artifact.data) };
    case "sleep":
      return { version: 1, spacing: "regular", blocks: sleepBlocks(artifact.data, artifact.previousNight, artifact.tasks ?? []) };
    case "walking_running":
    case "treadmill":
    case "free_training":
      return { version: 1, spacing: "loose", hue: WORKOUT_HUES[artifact.type], blocks: sessionBlocks(artifact.type, artifact.data) };
    case "web_page":
    case "youtube_transcript":
      return savedContentView(artifact.data.metadata);
    case "custom":
      return definition ? customArtifactView(definition, artifact.data.values) : undefined;
    default:
      return undefined;
  }
}

/** O artefato com a tela dele, quando o tipo tem uma. Chame por ultimo: a tela so pode sair do que a pessoa pode ler. */
export function withArtifactView<T extends ArtifactDto>(artifact: T, definition?: CustomArtifactDefinition): T {
  const view = artifactViewOf(artifact, definition);
  return view ? { ...artifact, view } : artifact;
}
