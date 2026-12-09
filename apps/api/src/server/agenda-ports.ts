import type { AgendaReaders } from "../api-core/agents/tools/agenda-read.tools";
import type { AgendaWriters } from "../api-core/agents/tools/agenda-writes.tools";
import type { CreateScheduledTaskUseCase } from "../api-core/scheduled-tasks/create-scheduled-task.usecase";
import type { GetArtifactUseCase } from "../features/get-artifact/get-artifact.usecase";
import type { GetRecurrenceUseCase } from "../features/get-recurrence/get-recurrence.usecase";
import type { GetTaskUseCase } from "../features/get-task/get-task.usecase";
import type { ListAgendaTasksUseCase } from "../features/list-agenda-tasks/list-agenda-tasks.usecase";
import type { ListArtifactsUseCase } from "../features/list-artifacts/list-artifacts.usecase";
import type { ListProjectsUseCase } from "../features/list-projects/list-projects.usecase";
import type { ListRecurrencesUseCase } from "../features/list-recurrences/list-recurrences.usecase";
import type { ListTrackedTasksUseCase } from "../features/list-tracked-tasks/list-tracked-tasks.usecase";
import type { SaveSleepNightUseCase } from "../features/save-sleep-night/save-sleep-night.usecase";
import type { SaveWhatsAppSummaryUseCase } from "../features/save-whatsapp-summary/save-whatsapp-summary.usecase";
import type { SaveWorkoutUseCase } from "../features/save-workout/save-workout.usecase";
import type { SearchPlacesUseCase } from "../features/search-places/search-places.usecase";

/** Os casos de uso das rotas que as ferramentas do agente geral chamam, com a identidade do dono do pedido (spec #321). */
export interface AgendaUseCases {
  getTask: Pick<GetTaskUseCase, "execute">;
  getArtifact: Pick<GetArtifactUseCase, "execute">;
  getRecurrence: Pick<GetRecurrenceUseCase, "execute">;
  listAgendaTasks: Pick<ListAgendaTasksUseCase, "execute">;
  listTrackedTasks: Pick<ListTrackedTasksUseCase, "execute">;
  listArtifacts: Pick<ListArtifactsUseCase, "execute">;
  listRecurrences: Pick<ListRecurrencesUseCase, "execute">;
  listProjects: Pick<ListProjectsUseCase, "execute">;
  searchPlaces: Pick<SearchPlacesUseCase, "execute">;
  saveWorkout: Pick<SaveWorkoutUseCase, "execute">;
  saveSleepNight: Pick<SaveSleepNightUseCase, "execute">;
  saveWhatsAppSummary: Pick<SaveWhatsAppSummaryUseCase, "execute">;
  createScheduledTask: Pick<CreateScheduledTaskUseCase, "execute">;
}

/** As leituras: os filtros da ferramenta viram os da rota HTTP (instantes como `Date`). */
export function agendaReaders(use: AgendaUseCases): AgendaReaders {
  const date = (value: string | undefined) => (value === undefined ? undefined : new Date(value));
  return {
    getTask: (userId, taskId) => use.getTask.execute({ taskId }, { userId }),
    getArtifact: (userId, artifactId) => use.getArtifact.execute({ artifactId }, { userId }),
    getRecurrence: (userId, recurrenceId) => use.getRecurrence.execute({ recurrenceId }, { userId }),
    listAgendaTasks: (userId, { from, to, ...rest }) => use.listAgendaTasks.execute({ ...rest, from: date(from), to: date(to) }, { userId }),
    listTrackedTasks: (userId, { from, to, ...rest }) => use.listTrackedTasks.execute({ ...rest, from: date(from), to: date(to) }, { userId }),
    listArtifacts: (userId, filter) => use.listArtifacts.execute(filter, { userId }),
    listRecurrences: (userId) => use.listRecurrences.execute({ userId }),
    listProjects: (userId) => use.listProjects.execute({ userId }),
    searchPlaces: (query, limit) => use.searchPlaces.execute({ query, ...(limit ? { limit } : {}) }),
  };
}

/** As escritas proprias: os mesmos casos de uso das rotas, sem HTTP. */
export function agendaWriters(use: AgendaUseCases): AgendaWriters {
  return {
    saveWorkout: (userId, input, writer) => use.saveWorkout.execute(input, { userId }, writer),
    saveSleepNight: (userId, input, writer) => use.saveSleepNight.execute(input, { userId }, writer),
    saveWhatsAppSummary: (userId, input, writer) => use.saveWhatsAppSummary.execute(input, { userId }, writer),
    createScheduledTask: (userId, body, turn) => use.createScheduledTask.execute(body, { userId }, turn),
  };
}
