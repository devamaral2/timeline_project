import {
  completeStructured,
  type JobContext,
  type JobHandler,
  LeaseLostError,
  RunCancelledError,
  RunFailedError,
  WorkerShutdownError,
} from "@repo/agents";
import { type ComposioToolkitDetails, composioHttpStatus, sanitizeHttpUrl } from "@repo/connections";
import type { ComposioToolDto, ComposioToolkitGuideContentDto } from "@repo/contracts";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { z } from "zod";
import type { PersonGateways } from "../connections/person-gateways";
import { createJobTripwire } from "../injection-guard/job-guard";
import { checkerModel } from "../model-choice/checker";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { toRunFailure } from "../structured-completion/structured-completion";

/** O tipo de execucao e de job da geracao do guia inicial de um toolkit do Composio. */
export const TOOLKIT_GUIDE_KIND = "toolkit-guide";

const GUIDE_TIMEOUT_MS = 120_000;
const MAX_TOOLS_IN_PROMPT = 80;

export const toolkitGuideOutputSchema = z
  .object({
    overview: z.string().trim().min(1),
    capabilities: z.array(
      z
        .object({
          group: z.string().trim().min(1),
          access: z.enum(["read", "write", "send"]),
          accessNote: z.string().trim().min(1).nullable().optional(),
          items: z.array(z.string().trim().min(1)).min(1),
        })
        .strict(),
    ),
    examples: z.array(
      z
        .object({
          command: z.string().trim().min(1).nullable(),
          prompt: z.string().trim().min(1),
        })
        .strict(),
    ),
    caveats: z.array(z.string().trim().min(1)),
    officialMcpDocUrl: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export type ToolkitGuideCompleteStructured = typeof completeStructured;

export interface ToolkitGuideHandlerOptions extends PersonRunOptions {
  /** O gateway do Composio (via `@repo/connections`) com a chave de quem abriu o servico. */
  gateways: PersonGateways;
  /** Orcamento da chamada ao modelo. */
  timeoutMs?: number;
  /** Substituicao para testes de integracao sem chamar um LLM real. */
  completeStructured?: ToolkitGuideCompleteStructured;
  /** Relogio deterministico opcional (usado em `generatedAt`). */
  now?: () => Date;
}

export interface ToolkitGuideResult {
  outcome: "completed" | "skipped";
  toolkitSlug: string;
  toolCount?: number;
}

function isFinalFailure(error: unknown, context: JobContext): boolean {
  const reason = context.signal.aborted ? context.signal.reason : undefined;
  if (error instanceof LeaseLostError || error instanceof WorkerShutdownError) return false;
  if (reason instanceof LeaseLostError || reason instanceof WorkerShutdownError) return false;
  if (error instanceof RunCancelledError || reason instanceof RunCancelledError) return true;
  if (error instanceof RunFailedError && !error.retryable) return true;
  return context.job.attempts >= context.job.maxAttempts;
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new RunCancelledError();
}

function readableFailureMessage(error: unknown, signal: AbortSignal): string {
  const reason = signal.aborted ? signal.reason : undefined;
  if (error instanceof RunCancelledError || reason instanceof RunCancelledError) {
    return "Geração do guia cancelada.";
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return "Não foi possível gerar o guia inicial deste serviço.";
}

const GUIDE_SYSTEM_PROMPT = [
  "Você é um redator técnico do Braid escrevendo um guia inicial curto, honesto e prático em português do Brasil para uma conexão do Composio.",
  "Use exclusivamente os metadados e ferramentas reais informados na entrada. Nunca invente ferramentas, comandos de chat ou recursos que não existam.",
  "Classifique os grupos de capacidades com `access` em `read` (leitura), `write` (escrita/rascunho/edição) ou `send` (envio/publicação/ação externa).",
  "Quando o serviço ainda não tiver comando ativo no chat do Braid (`enabledInChat: false`), deixe isso claro no `overview` e em `caveats` sem prometer execução imediata no chat.",
  "Use `officialMcpDocUrl` com o link oficial do MCP do Composio informado nos metadados.",
].join("\n\n");

function buildToolkitGuidePrompt(toolkit: ComposioToolkitDetails, tools: readonly ComposioToolDto[]): string {
  const enabledCount = tools.filter((tool) => tool.enabledInChat).length;
  const summarizedTools = tools.slice(0, MAX_TOOLS_IN_PROMPT).map((tool) => ({
    slug: tool.slug,
    name: tool.name,
    access: tool.access,
    enabledInChat: tool.enabledInChat,
    description: tool.description,
    requiredParams: tool.params.filter((param) => param.required).map((param) => `${param.name}:${param.type}`),
    optionalParams: tool.params.filter((param) => !param.required).slice(0, 6).map((param) => `${param.name}:${param.type}`),
  }));

  return JSON.stringify(
    {
      toolkit: {
        slug: toolkit.slug,
        name: toolkit.name,
        description: toolkit.description,
        categories: toolkit.categories,
        authSchemes: toolkit.authSchemes,
        toolsCount: toolkit.toolsCount ?? tools.length,
        docs: toolkit.docs,
      },
      braidChatSupport:
        enabledCount > 0
          ? { status: "enabled", enabledToolCount: enabledCount, command: toolkit.slug === "gmail" ? "/email" : null }
          : { status: "planned", enabledToolCount: 0, command: null },
      toolsTotalListed: tools.length,
      toolsTruncated: tools.length > MAX_TOOLS_IN_PROMPT,
      tools: summarizedTools,
    },
    null,
    2,
  );
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

function normalizeGuideContent(
  raw: z.output<typeof toolkitGuideOutputSchema>,
  fallbackMcpUrl: string,
): ComposioToolkitGuideContentDto {
  // O guia e de todos os usuarios e a tela chama o link de oficial: a URL do modelo so vale no mesmo host da doc do Composio.
  const fromModel = sanitizeHttpUrl(raw.officialMcpDocUrl);
  const trusted = fromModel !== null && hostOf(fromModel) === hostOf(fallbackMcpUrl) ? fromModel : null;
  const sanitizedMcpUrl = trusted ?? sanitizeHttpUrl(fallbackMcpUrl) ?? fallbackMcpUrl;
  return {
    overview: raw.overview.trim(),
    capabilities: raw.capabilities.map((cap) => ({
      group: cap.group.trim(),
      access: cap.access,
      ...(cap.accessNote ? { accessNote: cap.accessNote.trim() } : {}),
      items: cap.items.map((item) => item.trim()).filter(Boolean),
    })),
    examples: raw.examples.map((example) => ({
      command: example.command ? example.command.trim() : null,
      prompt: example.prompt.trim(),
    })),
    caveats: raw.caveats.map((caveat) => caveat.trim()).filter(Boolean),
    officialMcpDocUrl: sanitizedMcpUrl,
  };
}

const NO_PERSON_KEY = "Não foi possível gerar o guia: falta a chave do Composio de quem o pediu. Salve-a em Provedores e atualize o guia.";

/**
 * O servico e as ferramentas dele, lidos com a chave de quem abriu o servico. A chave so vive aqui: o que o modelo le depois e o
 * que o Composio devolveu, mascarado.
 */
async function readToolkit(
  options: Pick<ToolkitGuideHandlerOptions, "openKeys" | "gateways">,
  userId: string,
  slug: string,
  signal: AbortSignal,
): Promise<{ toolkit: ComposioToolkitDetails; tools: ComposioToolDto[] }> {
  const keys = options.openKeys({ userId });
  try {
    const key = await keys.get("composio");
    if (!key) throw new RunFailedError(NO_PERSON_KEY, false);
    const gateway = options.gateways(userId, key);
    const toolkit = await gateway.getToolkit(slug);
    if (!toolkit) throw new RunFailedError(`Serviço "${slug}" não encontrado no Composio.`, false);
    throwIfAborted(signal);
    const tools = await gateway.listTools(toolkit.slug);
    throwIfAborted(signal);
    return { toolkit: keys.mask.deep(toolkit), tools: keys.mask.deep(tools) };
  } catch (error) {
    if (composioHttpStatus(error) === 401) {
      const refusal = await keys.refused("composio");
      if (refusal) throw refusal;
    }
    throw keys.mask.error(error);
  } finally {
    keys.dispose();
  }
}

/**
 * Handler `toolkit-guide` do worker: consulta metadados e ferramentas reais do servico no Composio,
 * gera um guia inicial em portugues via `completeStructured` e grava o resultado em `composio_toolkit_guides`.
 */
export function createToolkitGuideHandler(options: ToolkitGuideHandlerOptions): JobHandler {
  const runStructured = options.completeStructured ?? completeStructured;

  return async (context): Promise<ToolkitGuideResult> => {
    const { store, run, fence, signal } = context;
    const parsed = parseAgentRunPayload(TOOLKIT_GUIDE_KIND, run.payload);
    if (!parsed?.success) {
      throw new RunFailedError(
        `The toolkit-guide payload is invalid: ${parsed ? parsed.error.message : "unknown kind"}`,
        false,
      );
    }

    const slug = (parsed.data as { toolkitSlug: string }).toolkitSlug.trim().toLowerCase();
    const existing = await store.toolkitGuides.get(slug);
    if (existing?.runId && existing.runId !== run.id) {
      return { outcome: "skipped", toolkitSlug: slug };
    }
    if (existing?.status === "ready" && existing.runId === run.id) {
      return { outcome: "completed", toolkitSlug: slug, toolCount: existing.toolCount ?? 0 };
    }

    try {
      throwIfAborted(signal);
      const { toolkit, tools } = await readToolkit(options, run.userId, slug, signal);

      // O guia e de todos: e escrito com o modelo de quem abriu o servico (`run.userId`), com a chave dele.
      const generated = await withPersonModel(options, context, async ({ model, keys, signal: personSignal }) => {
        // Os metadados e as descricoes das ferramentas sao texto do Composio, de terceiros, e o guia que sai disto e de todos: o texto
        // passa pela conferencia antes do modelo da pessoa.
        const prompt = buildToolkitGuidePrompt(toolkit, tools);
        const tripwire = createJobTripwire(context, { model: checkerModel(options, context.run.userId, keys), mask: keys.mask });
        const modelSignal = AbortSignal.any([personSignal, tripwire.signal]);
        await tripwire.require(prompt, { source: "mcp", tool: "toolkit-guide", address: slug }, modelSignal);
        try {
          return await runStructured({
            model,
            system: GUIDE_SYSTEM_PROMPT,
            messages: [{ role: "user", content: prompt }],
            schema: toolkitGuideOutputSchema,
            toolName: "deliver_toolkit_guide",
            toolDescription: "Entrega o guia inicial em português do serviço do Composio.",
            signal: modelSignal,
            timeoutMs: options.timeoutMs ?? GUIDE_TIMEOUT_MS,
            run: { store, runId: run.id, fence },
          });
        } catch (error) {
          throw toRunFailure(error);
        }
      });

      throwIfAborted(signal);
      const heartbeat = await store.jobs.heartbeat(fence);
      if (!heartbeat.held) throw new LeaseLostError(fence.jobId);
      if (heartbeat.cancelRequested) throw new RunCancelledError();

      const content = normalizeGuideContent(generated.value, toolkit.docs.composioMcpUrl);
      const generatedAt = (options.now?.() ?? new Date()).toISOString();
      const applied = await store.toolkitGuides.markReady(toolkit.slug, {
        guide: content,
        toolCount: tools.length,
        generatedAt,
        runId: run.id,
        fence,
      });

      if (!applied) return { outcome: "skipped", toolkitSlug: toolkit.slug };
      return { outcome: "completed", toolkitSlug: toolkit.slug, toolCount: tools.length };
    } catch (error) {
      if (isFinalFailure(error, context)) {
        await store.toolkitGuides
          .markFailed(slug, { error: readableFailureMessage(error, signal), runId: run.id, fence })
          .catch(() => undefined);
      }
      throw error;
    }
  };
}
