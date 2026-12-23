import type { ArtifactDto, ArtifactTaskLinkDto, CustomArtifactDefinition, FoodData, FoodRecipe, SleepData, SleepPreviousNight, TrainingData } from "@repo/contracts";
import { recipeBlocks, withArtifactView } from "@repo/generative-ui/view";
import { ArtifactContent } from "@/components/notes/ArtifactContent";
import { ViewBlocks } from "./ArtifactViewBlocks";

/** Para os testes: o artefato montado como o servidor o manda e desenhado como a tela o desenha. */
export function ServedArtifact({ definition, ...artifact }: Pick<ArtifactDto, "type" | "data"> & { tasks?: ArtifactTaskLinkDto[]; previousNight?: SleepPreviousNight | null; definition?: CustomArtifactDefinition }) {
  const dto = {
    id: "A1", name: "Artefato", schemaVersion: 1, global: false, derived: false, tags: [], revision: 1,
    createdAt: "2026-12-02T12:00:00.000Z", updatedAt: "2026-12-02T12:00:00.000Z", ...artifact,
  } as unknown as ArtifactDto;
  return <ArtifactContent artifact={withArtifactView(dto, definition)} />;
}

export const MealNote = ({ data }: { data: FoodData }) => <ServedArtifact type="food" data={data} />;
export const TrainingNote = ({ data }: { data: TrainingData }) => <ServedArtifact type="training" data={data} />;
export const MealRecipeView = ({ recipe }: { recipe: FoodRecipe }) => <ViewBlocks blocks={recipeBlocks(recipe)} />;

/** `agendaMinutes`: quanto durou, na agenda, a tarefa em que a noite aparece. */
export function SleepNote({ data, previousNight, agendaMinutes }: { data: SleepData; previousNight?: SleepPreviousNight | null; agendaMinutes: number | null }) {
  const start = new Date("2026-12-02T04:44:00.000Z");
  const tasks: ArtifactTaskLinkDto[] = agendaMinutes === null ? [] : [{
    taskId: "T1", relation: "creates", name: "Sono", actor: "human", kind: "sleep",
    startedAt: start.toISOString(), estimatedFinishAt: new Date(start.getTime() + agendaMinutes * 60_000).toISOString(),
  }];
  return <ServedArtifact type="sleep" data={data} previousNight={previousNight} tasks={tasks} />;
}
