import type { CustomArtifactDefinition, CustomArtifactIcon, CustomField, LayoutBlock } from "@repo/contracts";
import { assertProvenanceText } from "../../provenance";
import { ArtifactValidationError } from "../errors/artifact.errors";
import { customDefinitionErrors } from "../types/custom-rules";
import { ArtifactId } from "../value-objects/artifact-id";

export interface CustomTypeProps extends CustomArtifactDefinition {
  id: string;
  userId: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  createdByRunId?: string;
  idempotencyKey?: string;
}

/** Um tipo de artefato da pessoa (ADR 0074): os campos que cada registro guarda e o layout que os desenha. */
export class CustomType implements CustomArtifactDefinition {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly icon: CustomArtifactIcon;
  readonly hue: number;
  readonly fields: CustomField[];
  readonly layout: LayoutBlock[];
  readonly revision: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly createdByRunId: string | undefined;
  readonly idempotencyKey: string | undefined;

  private constructor(props: CustomTypeProps) {
    this.id = props.id;
    this.userId = props.userId;
    this.name = props.name;
    this.icon = props.icon;
    this.hue = props.hue;
    this.fields = props.fields;
    this.layout = props.layout;
    this.revision = props.revision;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    this.createdByRunId = props.createdByRunId;
    this.idempotencyKey = props.idempotencyKey;
  }

  static create(props: CustomArtifactDefinition & { userId: string; createdByRunId?: string; idempotencyKey?: string }): CustomType {
    const now = new Date();
    return CustomType.checked({ ...props, name: props.name.trim(), id: ArtifactId.create(), revision: 1, createdAt: now, updatedAt: now });
  }

  /** O que veio do banco ja foi conferido ao gravar. */
  static rehydrate(props: CustomTypeProps): CustomType {
    return new CustomType(props);
  }

  revise(changes: Partial<CustomArtifactDefinition>): CustomType {
    const { name = this.name, icon = this.icon, hue = this.hue, fields = this.fields, layout = this.layout } = changes;
    return CustomType.checked({ ...this, name: name.trim(), icon, hue, fields, layout, revision: this.revision + 1, updatedAt: new Date() });
  }

  private static checked(props: CustomTypeProps): CustomType {
    const errors = customDefinitionErrors(props);
    if (errors.length > 0) throw new ArtifactValidationError(errors.join("\n"));
    const fail = (message: string) => new ArtifactValidationError(message);
    assertProvenanceText("createdByRunId", props.createdByRunId, fail);
    assertProvenanceText("idempotencyKey", props.idempotencyKey, fail);
    return new CustomType(props);
  }
}
