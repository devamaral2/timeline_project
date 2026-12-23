import type { CustomArtifactDefinition, CustomArtifactIcon, CustomField, LayoutBlock } from "@repo/contracts";
import type { DataOrigin } from "@repo/contracts/data-origin";
import { assertProvenanceText, originAfter } from "../../provenance";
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
  /** De onde veio o tipo (ADR 0082). */
  origin: DataOrigin;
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
  /** De onde veio o tipo (ADR 0082). */
  readonly origin: DataOrigin;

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
    this.origin = props.origin;
  }

  static create(props: CustomArtifactDefinition & { userId: string; createdByRunId?: string; idempotencyKey?: string; origin?: DataOrigin }): CustomType {
    const now = new Date();
    return CustomType.checked({ ...props, name: props.name.trim(), id: ArtifactId.create(), revision: 1, createdAt: now, updatedAt: now, origin: props.origin ?? "person" });
  }

  /** O que veio do banco ja foi conferido ao gravar. */
  static rehydrate(props: CustomTypeProps): CustomType {
    return new CustomType(props);
  }

  /**
   * O tipo alterado, com a classe que ele passa a ter quando `author` o grava (ADR 0082): a pessoa so o devolve a `person`
   * escrevendo, e um agente nunca melhora a classe. O tipo e todo conteudo: alterar sempre o reescreve.
   */
  revise(changes: Partial<CustomArtifactDefinition>, author: DataOrigin = this.origin): CustomType {
    const { name = this.name, icon = this.icon, hue = this.hue, fields = this.fields, layout = this.layout } = changes;
    const origin = originAfter(author, { origin: this.origin, contentRewritten: true });
    return CustomType.checked({ ...this, name: name.trim(), icon, hue, fields, layout, origin, revision: this.revision + 1, updatedAt: new Date() });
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
