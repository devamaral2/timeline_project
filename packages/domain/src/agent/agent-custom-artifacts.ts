import type { CustomArtifactDefinition, CustomField, CustomValues } from "@repo/contracts";
import type { DataOrigin } from "@repo/contracts/data-origin";
import { Artifact } from "../artifacts/entities/artifact.entity";
import { CustomType } from "../artifacts/entities/custom-type.entity";
import { ArtifactNotFoundError, ArtifactValidationError } from "../artifacts/errors/artifact.errors";
import type { ArtifactRepository } from "../artifacts/ports/artifact-repository";
import type { CustomTypeRepository } from "../artifacts/ports/custom-type-repository";
import { customValuesErrors } from "../artifacts/types/custom-rules";
import type { ArtifactModel } from "../artifacts/value-objects/artifact-model";
import { ProjectNotFoundError } from "../projects/errors/project.errors";
import type { ProjectQuery } from "../projects/ports/project-query";
import { sameArtifact } from "./agent-edits";

/** De quem e a escrita, a execucao que a faz e a chave que impede a repeticao (ver `AgentWriteContext`). */
interface RecordInput {
  userId: string;
  runId: string;
  idempotencyKey: string;
  projectId?: string;
  name: string;
  values: CustomValues;
  tags?: string[];
  model?: ArtifactModel;
  /** A classe da execucao que escreve (ADR 0082). */
  origin: DataOrigin;
}

/**
 * Os tipos de artefato da pessoa e os registros deles, na mao do agente (ADR 0074). Um tipo nasce com o primeiro registro,
 * e so muda para uma forma em que os registros que ja existem continuam validos.
 */
export class AgentCustomArtifacts {
  constructor(
    private readonly types: CustomTypeRepository,
    private readonly artifacts: Pick<ArtifactRepository, "save" | "findById" | "update">,
    private readonly projects: Pick<ProjectQuery, "find">,
  ) {}

  list(userId: string): Promise<CustomType[]> {
    return this.types.listByUserId(userId);
  }

  async read(userId: string, typeId: string, limit: number): Promise<{ type: CustomType; records: Artifact[] }> {
    const type = await this.owned(userId, typeId);
    return { type, records: await this.types.recordsOf(type.id, limit) };
  }

  async createType(input: RecordInput & { definition: CustomArtifactDefinition }) {
    await this.assertProject(input);
    const type = CustomType.create({ ...input.definition, userId: input.userId, createdByRunId: input.runId, idempotencyKey: input.idempotencyKey, origin: input.origin });
    const same = (await this.list(input.userId)).find((other) => sameName(other.name, type.name));
    // A repeticao da mesma chamada encontra o proprio tipo: quem a reconhece e o repositorio, pela chave.
    if (same && same.idempotencyKey !== input.idempotencyKey) {
      throw new ArtifactValidationError(`O tipo "${same.name}" já existe (${same.id}): registre nele ou altere-o`);
    }
    return this.types.create(type, recordOf(type, input));
  }

  async updateType(input: { userId: string; id: string; changes: Partial<CustomArtifactDefinition>; origin: DataOrigin }): Promise<CustomType> {
    const current = await this.owned(input.userId, input.id);
    const revised = current.revise(input.changes, input.origin);
    const same = (await this.list(input.userId)).find((other) => other.id !== revised.id && sameName(other.name, revised.name));
    if (same) throw new ArtifactValidationError(`Já existe outro tipo chamado "${same.name}"`);
    if (input.changes.fields) {
      for (const record of await this.types.recordsOf(current.id)) {
        // Antes da conferencia dos valores: o que a mudanca relê passaria por ela, ou seria recusado sem dizer o que fazer.
        const reread = rereadField(current.fields, revised.fields, [customValuesOf(record)]);
        if (reread) {
          throw new ArtifactValidationError(
            `Não dá para trocar o tipo ou a unidade de "${reread.label}" (${reread.key}): o registro "${record.name}" (${record.id}) já tem valor nele. Crie um campo novo, com outra chave, e deixe este como está`,
          );
        }
        const [error] = customValuesErrors(revised.fields, customValuesOf(record));
        if (error) throw new ArtifactValidationError(`O registro "${record.name}" (${record.id}) deixaria de valer: ${error}`);
      }
    }
    await this.types.update(revised, current.revision);
    return revised;
  }

  async createRecord(input: RecordInput & { typeId: string }): Promise<{ record: Artifact; replayed: boolean }> {
    await this.assertProject(input);
    const fresh = recordOf(await this.owned(input.userId, input.typeId), input);
    const record = await this.artifacts.save(fresh);
    return { record, replayed: record.id !== fresh.id };
  }

  /** `values` e o registro inteiro como fica: repetir a chamada nao muda nada. */
  async updateRecord(input: { userId: string; id: string; name?: string; values: CustomValues; tags?: string[]; origin: DataOrigin }): Promise<Artifact> {
    const current = await this.artifacts.findById(input.id);
    if (!current?.customType || current.userId !== input.userId) throw new ArtifactNotFoundError(`Artifact not found: ${input.id}`);
    const revised = current.revise({ name: input.name, tags: input.tags, data: { typeId: current.customType.id, values: input.values } });
    if (sameArtifact(current, revised)) return current;
    const signed = revised.signedBy(input.origin);
    await this.artifacts.update(signed, input.userId, current.revision);
    return signed;
  }

  private async owned(userId: string, id: string): Promise<CustomType> {
    const type = await this.types.find(userId, id);
    if (!type) throw new ArtifactNotFoundError(`Artifact type not found: ${id}`);
    return type;
  }

  private async assertProject({ userId, projectId }: RecordInput): Promise<void> {
    if (projectId !== undefined && !(await this.projects.find(userId, projectId))) throw new ProjectNotFoundError();
  }
}

export const customValuesOf = (record: Artifact): CustomValues => (record.data as { values: CustomValues }).values;

/**
 * O campo que tem valor em alguma das linhas e passaria a dizer outra coisa com os campos novos: outro tipo, ou outra
 * unidade. Dar unidade a um campo que nao tinha nenhuma nao muda o que o numero diz.
 */
function rereadField(before: readonly CustomField[], after: readonly CustomField[], rows: readonly Record<string, unknown>[]): CustomField | undefined {
  for (const field of before) {
    const next = after.find((other) => other.key === field.key);
    const held = rows.map((row) => row[field.key]).filter((value) => value !== undefined);
    if (!next || held.length === 0) continue;
    if (next.type !== field.type) return field;
    if (field.type === "list" && next.type === "list") {
      const inner = rereadField(field.fields, next.fields, held.flat() as Record<string, unknown>[]);
      if (inner) return inner;
    } else if (field.type !== "list" && next.type !== "list" && field.unit && next.unit !== field.unit) return field;
  }
}

const sameName = (left: string, right: string) => left.localeCompare(right, "pt-BR", { sensitivity: "base" }) === 0;

function recordOf(type: CustomType, input: RecordInput): Artifact {
  return Artifact.create({
    userId: input.userId,
    name: input.name,
    type: "custom",
    data: { typeId: type.id, values: input.values },
    customType: type,
    tags: input.tags,
    model: input.model,
    projectId: input.projectId,
    createdByRunId: input.runId,
    idempotencyKey: input.idempotencyKey,
    origin: input.origin,
  });
}
