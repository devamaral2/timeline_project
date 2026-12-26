import type { AgentCapability, AnyAgentTool } from "@repo/agents";
import type { RunOriginPort } from "@repo/agents/store";
import type { ContentOrigin, CustomArtifactDefinition, CustomValues } from "@repo/contracts";
import type { DataOrigin } from "@repo/contracts/data-origin";
import { customArtifactDefinitionSchema, customValuesSchema } from "@repo/contracts/schemas";
import { type AgentWorkspace, type Artifact, type ArtifactModel, type CustomType, customDefinitionErrors, customValuesErrors, customValuesOf } from "@repo/domain";
import { customArtifactView } from "@repo/generative-ui/view";
import { z } from "zod";
import { agentWriteKey } from "../domain-capability/domain-capability";
import type { RunUpdatesPort } from "../domain-capability/run-updates-port";
import { type InternetSource, UNVERIFIED_ERROR_MESSAGE } from "../injection-guard/guard";
import { NAME_MAX, onlyKeys, optionalTags, optionalText, type Params, required } from "../domain-capability/tool-arguments";
import { CUSTOM_ARTIFACT_INSTRUCTION } from "./instruction";

export const CUSTOM_ARTIFACT_CAPABILITY = "custom-artifacts";
export const SAVE_CUSTOM_RECORD_TOOL = "save_custom_record";
export const LIST_CUSTOM_TYPES_TOOL = "list_custom_types";

/** Quantos registros a leitura de um tipo traz: o bastante para comparar sem encher o contexto. */
const RECORDS_READ = 10;

export interface CustomArtifactCapabilityOptions {
  /** Sem `custom` (um espaco que nao alcanca os tipos), nao ha capability. */
  workspace: Pick<AgentWorkspace, "custom">;
  userId: string;
  runId: string;
  projectId?: string;
  model?: ArtifactModel;
  updates?: RunUpdatesPort;
  /** A classe da execucao (ADR 0082): o que ela escreve a herda, e reler um tipo ou registro `tool` a marca. */
  origins: RunOriginPort;
}

const text = (value: string, details: unknown = null) => ({ content: [{ type: "text" as const, text: value }], details });
const parametersOf = (schema: z.ZodType) => {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema, { target: "draft-7", io: "input" });
  return parameters as { properties?: Record<string, unknown> };
};
const DEFINITION_PARAMETERS = parametersOf(customArtifactDefinitionSchema).properties ?? {};
const VALUES_PARAMETER = {
  type: "object",
  description: "The values by field key; a list is an array of objects, every row of a pasted table or CSV. Numbers are JSON numbers (\"1.287,40\" is 1287.4). Only what the user gave: leave out what is unknown, never invent.",
  additionalProperties: true,
};

function parsed<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`${label}:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/** `null` e como muitos modelos escrevem "nao sei": o campo fica de fora. */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null).map(([key, item]) => [key, withoutNulls(item)]));
}

/** As chaves em ordem, em qualquer nivel: o modelo que repete um registro pode escreve-las em outra. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sortedKeys(item)]));
}

const valuesIn = (params: Params): CustomValues => parsed(customValuesSchema, withoutNulls(params.values), "values");

/** Todos os erros de uma vez, da definicao e dos valores; e um layout que nao desenha nada com os dados da pessoa nao serve. */
function assertDrawn(definition: CustomArtifactDefinition, values: CustomValues): void {
  const errors = [...customDefinitionErrors(definition), ...customValuesErrors(definition.fields, values)];
  if (errors.length > 0) throw new Error(errors.join("\n"));
  const { blocks } = customArtifactView(definition, values);
  const drawn = blocks.flatMap((block) => (block.type === "group" ? block.children : [block])).filter((block) => block.type !== "title");
  if (drawn.length === 0) throw new Error("layout: no block draws anything with these values; point the blocks to fields the record has");
}

/**
 * O recibo de quem grava vai ao modelo sem a conferencia: so repete o nome que a chamada mandou. O que veio do banco fica de
 * fora, e o id basta (o cartao da pessoa le o nome por conta propria).
 */
const receipt = (id: string, sent: string | undefined) => (sent === undefined ? id : `${id} | ${sent}`);

const describeType = ({ id, name, icon, hue, fields, layout, origin }: CustomType) =>
  JSON.stringify({ id, name, icon, hue, fields, layout, origin });
const describeRecord = (record: Artifact) => JSON.stringify({ id: record.id, name: record.name, values: customValuesOf(record), origin: record.origin });

/** A conferencia de conteudo de um turno, como o `TurnContext` a entrega. */
export interface ContentScreen {
  guardInternet(capability: AgentCapability, source: InternetSource, only?: (tool: AnyAgentTool) => boolean): AgentCapability;
  screenContent(text: string, origin: ContentOrigin): Promise<string | undefined>;
}

/** A recusa de quem grava cita o que esta guardado (o registro que deixaria de valer, o nome do tipo): passa pela conferencia. */
const screenedRefusal = (tool: AnyAgentTool, screen: ContentScreen["screenContent"]): AnyAgentTool => ({
  ...tool,
  execute: async (toolCallId, params, signal) => {
    try {
      return await tool.execute(toolCallId, params, signal);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const withheld = await screen(message, { source: "app", tool: tool.name });
      if (withheld) throw new Error(`${UNVERIFIED_ERROR_MESSAGE} ${withheld}`);
      throw error;
    }
  },
});

/**
 * A capability sob a conferencia de conteudo (spec #432). Nomes, campos e valores sao conteudo guardado no app: o que
 * `list_custom_types` le passa por ela. O recibo de criar, alterar e registrar nao (e o eco do que o proprio agente acabou de
 * gravar, e retido ele contaria como nada gravado); a recusa dessas ferramentas passa.
 */
export function screenedCustomArtifacts(capability: AgentCapability, check: ContentScreen): AgentCapability {
  const reading = (tool: AnyAgentTool) => tool.name === LIST_CUSTOM_TYPES_TOOL;
  const guarded = check.guardInternet(capability, "app", reading);
  return { ...guarded, tools: (guarded.tools ?? []).map((tool) => (reading(tool) ? tool : screenedRefusal(tool, check.screenContent))) };
}

/** A capability dos tipos de artefato da pessoa (ADR 0074): ver, criar e alterar um tipo, e gravar um registro nele. */
export function createCustomArtifactCapability(options: CustomArtifactCapabilityOptions): AgentCapability | undefined {
  const { userId, runId } = options;
  const custom = options.workspace.custom;
  if (!custom) return undefined;

  /** O que vai aparecer no resultado: um tipo ou registro `tool` entre eles marca a execucao antes de o modelo o ler. */
  const seen = async (records: readonly { origin: DataOrigin }[]) => {
    if (records.some((entry) => entry.origin === "tool")) await options.origins.markOutsideRead();
  };

  const touched = (toolCallId: string, id: string, operation: "create" | "update") =>
    options.updates?.recordTouched({ runId, toolCallId, entities: [{ kind: "artifact", id, artifactType: "custom", operation, linkedTo: [] }] });

  const listTypes: AnyAgentTool = {
    name: LIST_CUSTOM_TYPES_TOOL,
    label: "List artifact types",
    description: `Lists the artifact types the user created, with fields and layout. With typeId, only that type and its latest ${RECORDS_READ} records with their values.`,
    parameters: { type: "object", properties: { typeId: { type: "string" } }, additionalProperties: false },
    execute: async (_toolCallId, params: Params) => {
      const typeId = optionalText(params, "typeId", 128);
      if (typeId) {
        const { type, records } = await custom.read(userId, typeId, RECORDS_READ);
        await seen([type, ...records]);
        return text([describeType(type), "Records:", ...records.map(describeRecord)].join("\n"), { count: records.length });
      }
      const types = await custom.list(userId);
      await seen(types);
      return text(types.length > 0 ? types.map(describeType).join("\n") : "The user has no artifact type of their own yet.", { count: types.length });
    },
  };

  const createType: AnyAgentTool = {
    name: "create_custom_type",
    label: "Create artifact type",
    description: "Creates a new artifact type for the user together with its first record, all or nothing. A refusal lists every mistake: fix them all and call again.",
    parameters: {
      type: "object",
      properties: {
        ...DEFINITION_PARAMETERS,
        recordName: { type: "string", description: "The title of the first record, e.g. \"Escalada no Cipó\"." },
        values: VALUES_PARAMETER,
        projectId: { type: "string", description: "Omit to use the project of this run." },
      },
      required: ["name", "icon", "hue", "fields", "layout", "recordName", "values"],
      additionalProperties: false,
    },
    execute: async (toolCallId, params: Params) => {
      const { recordName: _recordName, values: _values, projectId: _projectId, ...rest } = params;
      const definition = parsed(customArtifactDefinitionSchema, withoutNulls(rest), "type");
      const values = valuesIn(params);
      assertDrawn(definition, values);
      const recordName = required(params, "recordName", NAME_MAX);
      const created = await custom.createType({
        userId, runId, definition, values,
        idempotencyKey: agentWriteKey(runId, toolCallId),
        projectId: optionalText(params, "projectId", 128) ?? options.projectId,
        name: recordName,
        model: options.model,
        origin: await options.origins.current(),
      });
      await touched(toolCallId, created.record.id, "create");
      return text(`Type created: ${receipt(created.type.id, definition.name)}\nFirst record: ${receipt(created.record.id, recordName)}`, {
        typeId: created.type.id, artifactId: created.record.id, replayed: created.replayed,
      });
    },
  };

  const updateType: AnyAgentTool = {
    name: "update_custom_type",
    label: "Update artifact type",
    description:
      "Changes the name, icon, hue, fields or layout of a type; every record of it is drawn the new way at once. Send only what changes; fields and layout are the complete new lists. Existing records must stay valid: do not remove a field they use, nor change its type or unit (create a new field with another key).",
    parameters: {
      type: "object",
      properties: { id: { type: "string", description: "From list_custom_types." }, ...DEFINITION_PARAMETERS },
      required: ["id"],
      additionalProperties: false,
    },
    execute: async (_toolCallId, params: Params) => {
      const { id: _id, ...rest } = params;
      const changes = parsed(customArtifactDefinitionSchema.partial(), withoutNulls(rest), "type");
      if (Object.keys(changes).length === 0) throw new Error("update_custom_type: nothing to change");
      const type = await custom.updateType({ userId, id: required(params, "id", 128), changes, origin: await options.origins.current() });
      return text(`Type updated: ${receipt(type.id, changes.name)}`, { typeId: type.id });
    },
  };

  const saveRecord: AnyAgentTool = {
    name: SAVE_CUSTOM_RECORD_TOOL,
    label: "Save record",
    description:
      "Saves a record in one of the user's own artifact types. The same name and values in the same request are one record: two identical ones need different names. With id, replaces the values of that record (send all of them, not only what changed).",
    parameters: {
      type: "object",
      properties: {
        typeId: { type: "string", description: "The id of the type. Not needed with id." },
        id: { type: "string", description: "Only to correct a record that exists." },
        name: { type: "string", description: "The title of the record, short: \"Escalada no Cipó\"." },
        values: VALUES_PARAMETER,
        tags: { type: "array", items: { type: "string" } },
        projectId: { type: "string", description: "Omit to use the project of this run." },
      },
      required: ["values"],
      additionalProperties: false,
    },
    execute: async (toolCallId, params: Params) => {
      onlyKeys(params, ["typeId", "id", "name", "values", "tags", "projectId"], SAVE_CUSTOM_RECORD_TOOL);
      const values = valuesIn(params);
      const id = optionalText(params, "id", 128);
      const tags = optionalTags(params);
      if (id) {
        const sent = optionalText(params, "name", NAME_MAX);
        const record = await custom.updateRecord({ userId, id, values, tags, name: sent, origin: await options.origins.current() });
        await touched(toolCallId, record.id, "update");
        return text(`Record updated: ${receipt(record.id, sent)}`, { artifactId: record.id });
      }
      const typeId = required(params, "typeId", 128);
      const name = required(params, "name", NAME_MAX);
      const { record, replayed } = await custom.createRecord({
        userId, runId, typeId, values, tags,
        // Pelo conteudo, e nao pela chamada: o modelo que repete o mesmo registro no mesmo pedido nao o duplica. O nome entra:
        // duas sessoes iguais da pessoa sao gravadas com nomes diferentes.
        idempotencyKey: agentWriteKey(runId, JSON.stringify([typeId, name, sortedKeys(values)])),
        projectId: optionalText(params, "projectId", 128) ?? options.projectId,
        name,
        model: options.model,
        origin: await options.origins.current(),
      });
      await touched(toolCallId, record.id, "create");
      const again = replayed ? ". Only if the user really has two identical ones, save the other with a different name." : "";
      return text(`${replayed ? "The record already existed" : "Record saved"}: ${receipt(record.id, name)}${again}`, { artifactId: record.id, replayed });
    },
  };

  return { name: CUSTOM_ARTIFACT_CAPABILITY, tools: [listTypes, createType, updateType, saveRecord], instruction: CUSTOM_ARTIFACT_INSTRUCTION };
}

