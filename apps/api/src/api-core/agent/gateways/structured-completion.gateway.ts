import type { ModelSelection } from "@repo/contracts";
import { z } from "zod";

export interface StructuredCompletionInput {
  system: string;
  user: string;
  schemaName: string;
  /** JSON Schema da resposta. */
  schema: Record<string, unknown>;
  /** Orcamento da etapa: estourou, a chamada falha em vez de esperar. */
  timeoutMs: number;
  /** Teto da primeira tentativa; o que sobrar do orcamento fica para a segunda. Padrao: 60% do orcamento. */
  attemptMs?: number;
  /**
   * Esforco de raciocinio pedido ao modelo. Sem valor, o raciocinio fica desligado: custa 1-3 s por chamada.
   * Com valor, o texto do raciocinio volta em `reasoning` quando o modelo o entrega.
   */
  reasoning?: ReasoningEffort;
  /**
   * O provedor, o modelo e o esforco que o usuario escolheu para o pedido. Com ela, a chamada vai a esse modelo, no
   * esforco dela (o `reasoning` nao vale); sem ela, ao modelo fixo do servidor.
   */
  model?: ModelSelection;
  /**
   * Pede a saida presa ao schema (`output_config.format` da Anthropic), em vez do schema escrito no prompt. So para
   * schemas pequenos e simples: o limite de campos com uniao de tipos da saida presa nao cabe nos agentes de escrita.
   * Os provedores que nao a tem seguem pelo prompt.
   */
  strictSchema?: boolean;
  signal?: AbortSignal;
}

export type ReasoningEffort = "low" | "medium" | "high";

export interface StructuredCompletionResult {
  value: unknown;
  modelName: string;
  /** O que o modelo pensou antes de responder. Ausente quando nao foi pedido ou o modelo nao o expoe. */
  reasoning?: string;
  /** Os tokens que a chamada gastou, quando o provedor os informa. */
  usage?: TokenUsage;
}

/** Tokens gastos numa ou mais chamadas ao modelo. */
export interface TokenUsage {
  input: number;
  output: number;
  /** O custo em dolares que o provedor informou (o pi o traz em cada resposta); ausente quando ele nao informa. */
  costUsd?: number;
}

/** Uma chamada ao modelo com saida estruturada e sem ferramentas: o oposto do loop do agente. */
export interface StructuredCompletionGateway {
  complete(input: StructuredCompletionInput): Promise<StructuredCompletionResult>;
}

/** JSON Schema de um schema Zod, sem o `$schema` que alguns provedores recusam. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/**
 * O JSON de uma resposta em texto: o objeto inteiro, mesmo quando o modelo o cerca de crases ou de uma frase.
 * Lanca quando nao ha objeto ou ele nao fecha.
 */
export function jsonReply(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("no JSON object in the reply");
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * O formato pedido por escrito, para o provedor em que a saida presa ao schema nao cabe: o schema vai no fim do
 * prompt de sistema e quem chama valida a resposta.
 */
export function withSchemaInstruction(system: string, schema: Record<string, unknown>): string {
  return [
    system,
    "",
    "# Formato da resposta",
    "Responda só com um objeto JSON, sem texto antes ou depois e sem cercas de código, que siga este JSON Schema:",
    JSON.stringify(schema),
  ].join("\n");
}
