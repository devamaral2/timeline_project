import type { Recurrence } from "@repo/domain";
import type { RecurrenceDto } from "@repo/contracts";

export function toRecurrenceDto(recurrence: Recurrence): RecurrenceDto {
  return {
    ...recurrence.rule,
    id: recurrence.id,
    template: structuredClone(recurrence.template) as Record<string, unknown>,
    origin: recurrence.origin,
    revision: recurrence.revision,
    createdAt: recurrence.createdAt.toISOString(),
    updatedAt: recurrence.updatedAt.toISOString(),
  };
}
