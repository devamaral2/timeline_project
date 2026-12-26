import type { CustomArtifactIcon, CustomField, LayoutBlock } from "@repo/contracts";
import { CustomType } from "../../..";
import type { ArtifactTypeRow } from "../../database/tables";

export function customTypeOf(row: ArtifactTypeRow): CustomType {
  return CustomType.rehydrate({
    id: row.id,
    userId: row.userId,
    name: row.name,
    icon: row.icon as CustomArtifactIcon,
    hue: row.hue,
    fields: row.fields as CustomField[],
    layout: row.layout as LayoutBlock[],
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdByRunId: row.createdByRunId ?? undefined,
    idempotencyKey: row.idempotencyKey ?? undefined,
    origin: row.origin,
  });
}
