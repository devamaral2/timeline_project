import type { ArtifactDto } from "@repo/contracts";
import { dayKeyOf, isSameMonth, weekOf } from "@repo/timeline";
import type { FacetDef } from "@/lib/filters/facets";

/**
 * As facetas dos artefatos, para a gaveta de filtros da aba Artefatos (`lib/filters/facets.ts`): tag, quando foi
 * atualizado e se pertence a uma tarefa. Funções puras: quem chama passa o `now`. De quem é o artefato (Você, Agentes)
 * não está aqui: é o modo de visualização, que o shell guarda (`lib/tasks/view-mode.ts`). O tipo também não: a faixa de
 * glifos no topo da lista (`StatusPager`) é o seletor de tipo.
 */

/** Hoje, nesta semana (de domingo a sábado) e neste mês: o artefato de hoje tem os três. */
function updatedValues(artifact: ArtifactDto, now: Date): string[] {
  const todayKey = dayKeyOf(now);
  const dayKey = dayKeyOf(artifact.updatedAt);
  const values: string[] = [];
  if (dayKey === todayKey) values.push("today");
  if (weekOf(todayKey).includes(dayKey)) values.push("week");
  if (isSameMonth(dayKey, todayKey)) values.push("month");
  return values;
}

const UPDATED_NAMES: Record<string, string> = { today: "Hoje", week: "Esta semana", month: "Este mês" };
const OTHER_NAMES: Record<string, string> = { task: "Com tarefa", loose: "Sem tarefa" };

export function artifactFacetDefs(now: Date): FacetDef<ArtifactDto>[] {
  return [
    { id: "tag", label: "Tag", valuesOf: (artifact) => artifact.tags, labelOf: (value) => `#${value}` },
    {
      id: "updated",
      label: "Atualizado",
      valuesOf: (artifact) => updatedValues(artifact, now),
      labelOf: (value) => UPDATED_NAMES[value] ?? value,
      order: Object.keys(UPDATED_NAMES),
    },
    {
      id: "other",
      label: "Outros",
      valuesOf: (artifact) => [(artifact.tasks?.length ?? 0) > 0 ? "task" : "loose"],
      labelOf: (value) => OTHER_NAMES[value] ?? value,
      order: Object.keys(OTHER_NAMES),
    },
  ];
}
