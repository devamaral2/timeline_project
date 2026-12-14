import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { TaskCardQuery } from "@repo/domain";
import type { TaskCardDto } from "@repo/contracts";
import { toTaskCardDto } from "../../api-core/dto/task.dto";
import {
  NO_RECURRENCES,
  type RecurrenceMaterializer,
} from "../../api-core/recurrences/materialize-recurrences.usecase";

/** O teto da lista Sem status: o que a aba mostra de uma vez. */
export const MAX_REFERENCE_TASKS = 200;

/**
 * A aba Sem status da lista de tarefas: as tarefas de referencia (sem status) do usuario com inicio em `from` ou depois,
 * pelo inicio crescente. O cliente passa o comeco do dia de hoje no fuso da timeline.
 */
export class ListReferenceTasksUseCase {
  constructor(
    private readonly taskCardQuery: Pick<TaskCardQuery, "reference">,
    private readonly recurrences: RecurrenceMaterializer = NO_RECURRENCES,
  ) {}

  async execute(input: { from: Date }, actor: AuthenticatedUser): Promise<TaskCardDto[]> {
    // Uma serie de referencia (um compromisso que se repete) tambem entra na lista: gera ate o horizonte antes de ler.
    await this.recurrences.materialize(actor.userId);
    const cards = await this.taskCardQuery.reference({ userId: actor.userId, from: input.from, limit: MAX_REFERENCE_TASKS });
    return cards.map(toTaskCardDto);
  }
}
