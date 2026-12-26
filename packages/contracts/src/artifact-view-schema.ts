import { z } from "zod";
import type { ArtifactView, ViewBlock } from "./artifacts/artifact-view";

/** O formato da tela do artefato (ADR 0074) como esquema: o contrato que os tradutores do web, do Android e do Linux leem. */
const color = z.enum(["type", "brand", "sleep", "routine", "warning", "danger", "faint", "ink", "macro-protein", "macro-carbs", "macro-fat"]);
const amount = z.array(z.object({ value: z.string(), unit: z.string().optional() }).strict()).min(1);
const percent = z.number().min(0).max(100);
const say = { say: z.string().optional() };
const plot = {
  ...say,
  items: z.array(z.object({ label: z.string(), value: z.number(), text: z.string() }).strict()).min(1),
  goal: z.object({ value: z.number(), text: z.string() }).strict().optional(),
};
const children = z.lazy(() => z.array(viewBlockSchema));

export const viewBlockSchema: z.ZodType<ViewBlock> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ ...say, type: z.literal("title"), text: z.string(), size: z.enum(["md", "lg"]) }).strict(),
    z.object({
      ...say, type: z.literal("figures"), size: z.enum(["md", "lg"]), main: z.object({ label: z.string(), amount }).strict(),
      side: z.object({ label: z.string(), amount, say: z.string().optional() }).strict().optional(),
    }).strict(),
    z.object({ ...say, type: z.literal("progress"), label: z.string().optional(), value: z.string().optional(), percent, color }).strict(),
    z.object({
      ...say, type: z.literal("stats"),
      items: z.array(z.object({ value: z.string(), label: z.string(), hint: z.string().optional(), tone: z.enum(["good", "warn", "bad"]).optional() }).strict()).min(1).max(4),
    }).strict(),
    z.object({
      ...say, type: z.literal("parts"), layout: z.enum(["rows", "columns"]), bar: z.enum(["thin", "thick", "none"]), dense: z.boolean().optional(),
      items: z.array(z.object({
        label: z.string(), weight: z.number().min(0), color, amount, share: z.string().optional(), pill: z.string().optional(), say: z.string().optional(),
      }).strict()).min(1),
    }).strict(),
    z.object({
      ...say, type: z.literal("facts"), dense: z.boolean().optional(),
      items: z.array(z.object({
        label: z.string(), value: z.string(), aside: z.string().optional(), asideFirst: z.boolean().optional(), pill: z.string().optional(),
      }).strict()).min(1),
    }).strict(),
    z.object({
      ...say, type: z.literal("rows"), size: z.enum(["md", "lg"]),
      items: z.array(z.object({
        title: z.string(), note: z.string().optional(), amount: amount.optional(), amountSay: z.string().optional(),
        detail: z.array(z.object({ title: z.string(), note: z.string(), chips: z.array(z.string()) }).strict()).optional(),
      }).strict()).min(1),
    }).strict(),
    z.object({ ...say, type: z.literal("pairs"), items: z.array(z.object({ label: z.string(), value: z.string() }).strict()).min(1) }).strict(),
    z.object({ ...say, type: z.literal("steps"), items: z.array(z.string()).min(1) }).strict(),
    z.object({
      ...say, type: z.literal("table"), roomy: z.boolean().optional(),
      columns: z.array(z.object({ label: z.string(), hint: z.string().optional(), strong: z.boolean().optional() }).strict()).min(1),
      rows: z.array(z.object({ cells: z.array(z.string().nullable()), bar: percent.optional(), faded: z.boolean().optional() }).strict()).min(1),
    }).strict(),
    z.object({
      ...say, type: z.literal("ranges"),
      items: z.array(z.object({ label: z.string(), value: z.string(), min: z.string(), max: z.string(), position: percent }).strict()).min(1),
    }).strict(),
    z.object({
      ...say, type: z.literal("scale"), max: z.number().int().min(2).max(10),
      items: z.array(z.object({ label: z.string(), value: z.string(), amount: z.number() }).strict()).min(1),
    }).strict(),
    z.object({
      ...say, type: z.literal("route"), width: z.number().positive(), height: z.number().positive(), points: z.array(z.tuple([z.number(), z.number()])).min(2),
    }).strict(),
    z.object({ ...plot, type: z.literal("bars") }).strict(),
    z.object({ ...plot, type: z.literal("line") }).strict(),
    z.object({ ...say, type: z.literal("text"), text: z.string(), style: z.enum(["body", "foot", "meta"]) }).strict(),
    z.object({ ...say, type: z.literal("status"), text: z.string(), tone: z.enum(["pending", "error", "info"]) }).strict(),
    z.object({
      ...say, type: z.literal("section"), style: z.enum(["rule", "list", "head", "sub"]), title: z.string(), count: z.number().int().optional(),
      badge: z.string().optional(), children,
    }).strict(),
    z.object({ ...say, type: z.literal("group"), label: z.string().optional(), children }).strict(),
  ]),
);

export const artifactViewSchema: z.ZodType<ArtifactView> = z
  .object({ version: z.literal(1), hue: z.number().optional(), spacing: z.enum(["regular", "loose"]), blocks: z.array(viewBlockSchema).min(1) })
  .strict();
