/**
 * O agente geral num modelo de janela pequena, como os do computador da pessoa (ADR 0107). As declaracoes das tools e as instrucoes
 * somam mais de 30 mil tokens: nao cabem em 32 mil, e um computador comum leva minutos para le-las. Nenhuma tool se perde: a que se usa
 * todo dia entra inteira, e a grande e rara entra com uma frase, e o modelo pede os argumentos dela por `tool_details` antes de usar.
 */
import { type AgentCapability, type AnyAgentTool, loadPi } from "@repo/agents";

export const TOOL_DETAILS_CAPABILITY = "tool-details";
export const TOOL_DETAILS_TOOL = "tool_details";

/** As do dia a dia: inteiras mesmo quando grandes, para criar e achar uma tarefa, ou uma que se repete, sem uma ida a mais. */
const EVERYDAY = new Set(["create_task", "update_task", "list_tracked_tasks", "list_agenda_tasks", "create_artifact", "update_artifact", "list_artifacts", "create_recurrence", "create_scheduled_task"]);
/** Ate este tamanho a declaracao custa pouco mais que a frase que a trocaria. */
const SMALL_DECLARATION_CHARS = 1_000;
/** A instrucao so das tools resumidas vai junto dos detalhes quando passa disto. */
const LONG_INSTRUCTION_CHARS = 1_200;
const MAX_SUMMARY_CHARS = 160;

/** O que da declaracao so explica ou confere um valor: fica nos detalhes, e quem confere e a tool de verdade. */
const EXPLANATIONS = new Set([
  "description", "title", "examples", "default", "$schema", "format", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum",
  "multipleOf", "minItems", "maxItems", "uniqueItems",
]);
/** Um formato curto ("HH:MM") custa pouco e impede o valor errado; os longos (uma data ISO inteira) ficam nos detalhes. */
const SHORT_PATTERN_CHARS = 60;
/** Ate este tamanho os argumentos entram com tudo o que tem dentro; acima, so o nome e o tipo de cada um. */
const SMALL_ARGUMENTS_CHARS = 1_000;

type Schema = Record<string, unknown>;
const isSchema = (value: unknown): value is Schema => typeof value === "object" && value !== null && !Array.isArray(value);
const mapValues = (object: unknown, change: (value: unknown) => unknown): Schema =>
  Object.fromEntries(Object.entries(isSchema(object) ? object : {}).map(([name, value]) => [name, change(value)]));

const withoutExplanations = (schema: unknown): unknown => {
  if (Array.isArray(schema)) return schema.map(withoutExplanations);
  if (!isSchema(schema)) return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !EXPLANATIONS.has(key) && !(key === "pattern" && String(value).length > SHORT_PATTERN_CHARS))
      .map(([key, value]) => [key, key === "properties" ? mapValues(value, withoutExplanations) : key === "enum" || key === "const" ? value : withoutExplanations(value)]),
  );
};

/** So o tipo: sem `properties` nem `items`, o `llama-server` aceita qualquer coisa dentro. */
const onlyType = (schema: unknown): unknown => {
  if (!isSchema(schema)) return schema;
  const union = (["anyOf", "oneOf"] as const).find((key) => Array.isArray(schema[key]));
  if (union) return { [union]: [...new Map((schema[union] as unknown[]).map(onlyType).map((item) => [JSON.stringify(item), item])).values()] };
  return schema.type === "object" || schema.type === "array" ? { type: schema.type } : schema;
};

/**
 * Os argumentos sem a explicacao, e nunca sem os nomes: o `llama-server` so deixa o modelo escrever o que a declaracao tem, e uma
 * declaracao vazia o faria chamar a tool com `{}` para sempre.
 */
const shapeOf = (parameters: unknown): unknown => {
  const shape = withoutExplanations(parameters);
  if (!isSchema(shape) || !isSchema(shape.properties) || JSON.stringify(shape).length <= SMALL_ARGUMENTS_CHARS) return shape;
  return { type: "object", properties: mapValues(shape.properties, onlyType), ...(shape.required ? { required: shape.required } : {}) };
};

const summaryOf = (description: string): string => {
  const first = /^[\s\S]*?[.!?](?=\s|$)/.exec(description.trim())?.[0] ?? description.trim();
  return first.length <= MAX_SUMMARY_CHARS ? first : `${first.slice(0, MAX_SUMMARY_CHARS).trimEnd()}…`;
};

const isSummarized = (tool: AnyAgentTool): boolean =>
  !EVERYDAY.has(tool.name) && tool.description.length + JSON.stringify(tool.parameters).length > SMALL_DECLARATION_CHARS;

const detailsOf = (tool: AnyAgentTool, instruction?: string): string =>
  [`${tool.name}: ${tool.description}`, `Arguments (JSON Schema): ${JSON.stringify(tool.parameters)}`, instruction].filter(Boolean).join("\n\n");

/** As capabilities com as tools grandes e raras resumidas, e a `tool_details` no fim quando ha alguma. */
export async function fitSmallWindow(capabilities: readonly AgentCapability[]): Promise<AgentCapability[]> {
  const { ai } = await loadPi();
  const details = new Map<string, string>();
  const fitted = capabilities.map((capability): AgentCapability => {
    const tools = capability.tools ?? [];
    if (!tools.some(isSummarized)) return capability;
    // A instrucao de uma capability rara e longa so interessa a quem vai usa-la.
    const moved = !tools.some((tool) => EVERYDAY.has(tool.name)) && (capability.instruction?.length ?? 0) > LONG_INSTRUCTION_CHARS;
    const { instruction, ...rest } = capability;
    return {
      ...rest,
      ...(instruction !== undefined && !moved ? { instruction } : {}),
      tools: tools.map((tool): AnyAgentTool => {
        if (!isSummarized(tool)) return tool;
        const text = detailsOf(tool, moved ? instruction : undefined);
        details.set(tool.name, text);
        return {
          ...tool,
          description: `${summaryOf(tool.description)} Before the first use, call ${TOOL_DETAILS_TOOL} with "${tool.name}" to learn its arguments.`,
          parameters: shapeOf(tool.parameters) as never,
          // A declaracao curta confere pouco: quem confere e a de verdade, e o erro ja ensina os argumentos.
          execute: async (toolCallId, params, signal, onUpdate) => {
            let valid: unknown;
            try {
              valid = ai.validateToolArguments(tool as never, { type: "toolCall", id: toolCallId, name: tool.name, arguments: (params ?? {}) as never });
            } catch (error) {
              throw new Error(`${error instanceof Error ? error.message : String(error)}\n\nFix the arguments and call ${tool.name} again. ${detailsOf(tool)}`);
            }
            return tool.execute(toolCallId, valid as never, signal, onUpdate);
          },
        };
      }),
    };
  });
  if (details.size === 0) return fitted;
  const names = [...details.keys()];
  const toolDetails: AnyAgentTool = {
    name: TOOL_DETAILS_TOOL,
    label: "Tool details",
    description: "Returns the full description and the arguments of one of your tools. Call it before the first use of a tool whose description asks for it.",
    parameters: { type: "object", properties: { tool: { type: "string", enum: names, description: "The name of the tool." } }, required: ["tool"] } as never,
    execute: async (_toolCallId, params) => {
      const name = String((params as { tool?: unknown } | undefined)?.tool ?? "");
      const text = details.get(name);
      if (!text) throw new Error(`There are no details for "${name}". Tools with details: ${names.join(", ")}`);
      return { content: [{ type: "text" as const, text }], details: { tool: name } };
    },
  };
  return [...fitted, { name: TOOL_DETAILS_CAPABILITY, tools: [toolDetails], returnsInstructions: true }];
}
