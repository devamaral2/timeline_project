import { z } from "zod";
import type { CustomArtifactDefinition } from "./artifacts/custom-artifact";

/** A forma dos tipos de artefato da pessoa (ADR 0074). As descricoes chegam ao modelo: e deste esquema que sai o da ferramenta dele. */
export const customArtifactIconSchema = z.enum([
  "activity", "book", "calendar", "camera", "car", "chart", "coffee", "dumbbell", "flag",
  "heart", "home", "leaf", "map", "mountain", "music", "paw", "star", "wallet",
]);

const field = {
  key: z.string().describe("snake_case, without accents. Never changes afterwards."),
  label: z.string().describe("The name on the screen, in the user's language, e.g. \"Grau mais alto\"."),
  required: z.boolean().optional().describe("true only when a record makes no sense without it."),
};
const scalarFieldSchema = z.object({
  ...field,
  type: z.enum(["text", "number", "duration", "date", "choice", "boolean"]).describe("duration is in minutes; date is YYYY-MM-DD."),
  unit: z.string().max(12).optional().describe("Only number: kg, km, bpm, °C, %. Money is \"R$\", written as R$ 287,40."),
  options: z.array(z.string().min(1).max(40)).optional().describe("Only choice: the allowed values."),
}).strict();
const listFieldSchema = z.object({ ...field, type: z.literal("list"), fields: z.array(scalarFieldSchema) }).strict();

const layoutValueSchema = z
  .union([
    z.string().describe("The key of a field that is not a list."),
    z.object({ list: z.string(), op: z.literal("count"), label: z.string() }).strict(),
    z.object({ list: z.string(), op: z.enum(["sum", "avg", "max", "min"]), of: z.string().describe("A number or duration field of the list."), label: z.string() }).strict(),
  ])
  .describe("A field key, or an account over a list with the label to show.");

const title = { title: z.string().optional().describe("The section name above the block.") };
const layoutBlockSchema = z.discriminatedUnion("type", [
  z.object({ ...title, type: z.literal("figures"), main: layoutValueSchema, side: layoutValueSchema.optional() }).strict(),
  z.object({ ...title, type: z.literal("stats"), items: z.array(layoutValueSchema) }).strict(),
  z.object({ ...title, type: z.literal("facts"), items: z.array(layoutValueSchema) }).strict(),
  z.object({ ...title, type: z.literal("scale"), max: z.number(), items: z.array(layoutValueSchema) }).strict(),
  z.object({ ...title, type: z.literal("bars"), list: z.string(), label: z.string(), value: z.string(), goal: z.number().optional() }).strict(),
  z.object({ ...title, type: z.literal("line"), list: z.string(), label: z.string(), value: z.string(), goal: z.number().optional() }).strict(),
  z.object({ ...title, type: z.literal("parts"), list: z.string(), label: z.string(), value: z.string() }).strict(),
  z.object({ ...title, type: z.literal("rows"), list: z.string(), name: z.string(), notes: z.array(z.string()).optional(), value: z.string().optional() }).strict(),
  z.object({ ...title, type: z.literal("table"), list: z.string(), columns: z.array(z.string()), bar: z.string().optional() }).strict(),
  z.object({ ...title, type: z.literal("text"), field: z.string() }).strict(),
]);

export const customArtifactDefinitionSchema = z
  .object({
    name: z.string().describe("A short noun, singular: \"Escalada\", \"Leitura\"."),
    icon: customArtifactIconSchema,
    hue: z.number().describe("The colour of the type, 0 to 359 on the OKLCH wheel."),
    fields: z.array(z.union([scalarFieldSchema, listFieldSchema])),
    layout: z.array(layoutBlockSchema),
  })
  .strict() satisfies z.ZodType<CustomArtifactDefinition>;

const customScalarSchema = z.union([z.string(), z.number(), z.boolean()]);
export const customValuesSchema = z.record(z.string(), z.union([customScalarSchema, z.array(z.record(z.string(), customScalarSchema))]));
export const customDataSchema = z.object({ typeId: z.string(), values: customValuesSchema }).strict();
export const customTypeRefSchema = z.object({ id: z.string(), name: z.string(), icon: customArtifactIconSchema, hue: z.number() }).strict();
