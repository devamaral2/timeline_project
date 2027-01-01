/**
 * Fixtures dos detalhes do projeto: as respostas de `GET /api/projects/{projectId}` (uma por par de limites que a tela
 * pede) e de `PATCH /api/projects/{projectId}`, validadas pelos schemas do contrato, e a linha de baixo de cada tarefa e
 * de cada artefato, montada com as funções do web como o `ProjectDetailScreen.tsx` a monta.
 */
import { artifactSchema, projectDetailSchema, projectInfoSchema, taskCardSchema, updateProjectInputSchema } from "../../../packages/contracts/src/schemas";
import { artifactTypeLabel } from "../../../apps/web/src/lib/artifacts/artifact-model";
import { whenLabel } from "../../../apps/web/src/lib/notes/notes-model";
import { cardWhenLabel } from "../../../apps/web/src/lib/tasks/card-text";
import { humanStatusNames, REFERENCE_STATUS_NAME } from "./status-names";
import { DOCUMENTS_NOW } from "./documents";
import { PERSONAL_PROJECT, TIMELINE_PROJECT } from "./project";

const TASK_COUNT = 23;
const ARTIFACT_COUNT = 12;

const two = (n: number) => String(n).padStart(2, "0");
/** O de número maior é o mexido por último: a API os manda do maior para o menor. */
const updatedAtOf = (n: number) => `2026-09-10T10:${two(n)}:00.000Z`;
const newestFirst = (count: number) => Array.from({ length: count }, (_, index) => count - index);

/** As primeiras tarefas variam de executor e de status; as demais são a fazer sem data. */
const taskVariants: Record<number, Record<string, unknown>> = {
  23: { status: "todo", startedAt: "2026-09-14T12:00:00.000Z", estimatedFinishAt: "2026-09-14T13:00:00.000Z" },
  22: { kind: "meal", status: "done", startedAt: "2026-09-13T15:00:00.000Z" },
  21: { startedAt: "2026-09-15T18:00:00.000Z" },
  20: { status: "todo", startedAt: "2026-09-14T14:48:00.000Z" },
  19: { status: "done", startedAt: "2026-09-12T15:00:00.000Z" },
  18: { status: "todo", longRunning: true, estimatedFinishAt: "2026-11-30T15:00:00.000Z" },
};

function taskOf(n: number) {
  return taskCardSchema.parse({
    id: `task-${two(n)}`,
    actor: "human",
    kind: "common",
    ...(taskVariants[n] ? {} : { status: "todo" }),
    priority: "medium",
    name: `Tarefa ${two(n)}`,
    description: "",
    project: TIMELINE_PROJECT,
    longRunning: false,
    notifyOffsetsMinutes: [],
    tags: [],
    artifactTypes: [],
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: updatedAtOf(n),
    ...taskVariants[n],
  });
}

const artifactVariants: Record<number, Record<string, unknown>> = {
  12: { updatedAt: "2026-09-14T12:12:00.000Z" },
  11: {
    type: "food",
    data: { description: "Arroz e feijão", items: [], totals: { totalCaloriesKcal: 0, totalProteinGrams: 0, totalCarbohydrateGrams: 0, totalFatGrams: 0, totalFiberGrams: 0 } },
    updatedAt: "2026-09-13T21:00:00.000Z",
  },
  10: { type: "news" },
};

function artifactOf(n: number) {
  return artifactSchema.parse({
    id: `art-${two(n)}`,
    name: `Artefato ${two(n)}`,
    type: "text",
    data: { body: "Texto" },
    schemaVersion: 1,
    global: false,
    derived: false,
    tags: [],
    project: TIMELINE_PROJECT,
    revision: 1,
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: updatedAtOf(n),
    ...artifactVariants[n],
  });
}

const tasks = newestFirst(TASK_COUNT).map(taskOf);
const artifacts = newestFirst(ARTIFACT_COUNT).map(artifactOf);

const info = {
  ...TIMELINE_PROJECT,
  automatic: { glyph: TIMELINE_PROJECT.glyph, hue: TIMELINE_PROJECT.hue },
  description: "A linha do tempo do Braid.\nWeb, API e o app Android.\nTudo o que se faz num dia.\nE o que ficou para depois.",
  repository: "ana/braid",
  createdAt: "2026-09-01T12:00:00.000Z",
  updatedAt: "2026-09-14T12:12:00.000Z",
};

const computers = [{ id: "00000000-0000-4000-8000-000000000001", name: "mesa-linux" }];

/** A resposta da API a um par de limites: o começo de cada lista e quantos são ao todo. */
function page(taskLimit: number, artifactLimit: number) {
  return projectDetailSchema.parse({
    ...info,
    computers,
    tasks: { items: tasks.slice(0, taskLimit), total: tasks.length },
    artifacts: { items: artifacts.slice(0, artifactLimit), total: artifacts.length },
  });
}

/** Cópia da linha de baixo que o `ProjectDetailScreen.tsx` escreve na tarefa e no artefato. */
function rows(now: Date) {
  return {
    now: now.toISOString(),
    tasks: tasks.slice(0, 10).map((card) => {
      const status = card.status ? humanStatusNames[card.status as keyof typeof humanStatusNames] : REFERENCE_STATUS_NAME;
      return { id: card.id, sub: `${status} · ${cardWhenLabel(card, now)}` };
    }),
    artifacts: artifacts.slice(0, 10).map((artifact) => ({ id: artifact.id, sub: `${artifactTypeLabel(artifact.type)} · ${whenLabel(artifact.updatedAt, now)}` })),
  };
}

const saved = "A reforma da casa.";

/**
 * Os detalhes como o servidor de antes da ADR 0034 os mandava, para o APK publicado antes do deploy: sem `automatic`,
 * `glyphChosen`, `hue`, `repository` nem `computers`, e com `glyph` só quando escolhido. Não passa pelo contrato de hoje, que os exige.
 */
function olderServerDetail() {
  const detail = page(10, 10);
  const { automatic: _automatic, glyphChosen: _chosen, hue: _hue, repository: _repository, computers: _computers, ...older } = detail;
  const reference = <P extends { glyph: string; glyphChosen: boolean; hue: number | null }>(
    { glyph: _glyph, glyphChosen: _glyphChosen, hue: _referenceHue, ...project }: P,
  ) => project;
  return {
    ...older,
    glyph: "knot",
    tasks: { ...detail.tasks, items: detail.tasks.items.map((card) => ({ ...card, project: reference(card.project) })) },
    artifacts: { ...detail.artifacts, items: detail.artifacts.items.map((artifact) => ({ ...artifact, project: artifact.project && reference(artifact.project) })) },
  };
}

export function projectDetailFixtures(): Record<string, unknown> {
  return {
    "project-detail": page(10, 10),
    "project-detail-tasks-20": page(20, 10),
    "project-detail-tasks-30": page(30, 10),
    "project-detail-artifacts-20": page(10, 20),
    "project-detail-empty": projectDetailSchema.parse({
      ...PERSONAL_PROJECT,
      automatic: { glyph: PERSONAL_PROJECT.glyph, hue: PERSONAL_PROJECT.hue },
      description: "",
      repository: null,
      computers: [],
      createdAt: "2026-09-01T12:00:00.000Z",
      updatedAt: "2026-09-01T12:00:00.000Z",
      tasks: { items: [], total: 0 },
      artifacts: { items: [], total: 0 },
    }),
    "project-detail-info-saved": projectInfoSchema.parse({ ...info, description: saved, updatedAt: DOCUMENTS_NOW }),
    "project-detail-info-cleared": projectInfoSchema.parse({ ...info, description: "", updatedAt: DOCUMENTS_NOW }),
    "project-detail-info-appearance-saved": projectInfoSchema.parse({ ...info, glyph: "knot", glyphChosen: true, color: "teal", hue: 185, updatedAt: DOCUMENTS_NOW }),
    "project-detail-info-repository-removed": projectInfoSchema.parse({ ...info, repository: null, updatedAt: DOCUMENTS_NOW }),
    "project-detail-repository-input": updateProjectInputSchema.parse({ repository: "ana/braid" }),
    "project-detail-repository-remove-input": updateProjectInputSchema.parse({ repository: null }),
    "project-detail-update-input": updateProjectInputSchema.parse({ description: saved }),
    "project-detail-clear-input": updateProjectInputSchema.parse({ description: "" }),
    "project-detail-appearance-input": updateProjectInputSchema.parse({ glyph: "knot", color: "teal" }),
    "project-detail-appearance-reset-input": updateProjectInputSchema.parse({ glyph: null, color: null }),
    "project-detail-rows": rows(new Date(DOCUMENTS_NOW)),
    "project-detail-older-server": olderServerDetail(),
  };
}
