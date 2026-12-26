import type { ReserveUsage } from "@repo/agents/catalog";
import type { AgentRun, AgentsStore } from "@repo/agents/store";
import { isOpenAgentRun } from "@repo/contracts";
import { agentRunUpdateDataSchemas } from "@repo/contracts/agent-runs";
import { voidedRequestDetail } from "@repo/contracts/external-writes";
import type { ClaimedExternalWrite, ExternalWriteRequestStore, ExternalWriteSettlement } from "@repo/domain";
import type { LogSink } from "@repo/runtime";
import { maskSecrets, sanitizeEntries } from "@repo/sanitizer";
import type { WorkerFeature } from "../../runtime/worker-runtime";
import { withoutRedirects } from "../general-agent/mcp/capability";
import { type McpServerSpec, resolveServer } from "../general-agent/mcp/config";
import { loadPiMcp } from "../general-agent/mcp/pi-mcp";
import { type OpenRunKeys, type RunKeys, VaultKeyRefusedError } from "../run-keys/run-keys";
import { requestDigest } from "./approval";
import type { PinnedState } from "./catalog";
import { catalogOf } from "./catalogs";
import { createContinuations } from "./continuation";
import type { ExternalWriteEntry } from "./gate";

/**
 * O pedido que a pessoa aprovou (spec #569, ADR 0095): o worker manda ao servico exatamente os parametros gravados, sem modelo.
 * A passagem para `executing` e uma transacao no banco, entao um pedido e chamado uma vez; o que se perde no meio vira
 * `unknown` e **nunca** se repete. So roda o pedido de uma execucao que ja acabou de pedir: o de uma cancelada, apagada ou
 * barrada pela conferencia de conteudo deixa de valer, e o de uma conversa tambem quando ela falhou. Depois dos desfechos, a
 * conversa continua (`continuation.ts`).
 */

const DEFAULT_POLL_MS = 500;
const CONNECT_TIMEOUT_MS = 15_000;
const CALL_TIMEOUT_MS = 60_000;
/** Depois disto sem desfecho, quem pegou o pedido e dado como morto. Maior que conectar mais chamar. */
const LEASE_MS = 5 * 60_000;
const CONCURRENCY = 4;
const DETAIL_CHARS = 2000;

export interface ApprovedWritesOptions {
  requests: Pick<
    ExternalWriteRequestStore,
    "claimApproved" | "settle" | "abandonExpired" | "expirePending" | "listOpen" | "invalidate" | "listToContinue" | "markContinued"
  >;
  /** O `agents.db`: a execucao que pediu, o log dela e o turno que continua a conversa. */
  store: Pick<AgentsStore, "log" | "runs" | "enqueueTurn" | "closeAwaiting">;
  /** O registro de uso do turno que continua a conversa. */
  reserve: ReserveUsage;
  /** Onde se confere o estado que a aprovacao prendeu (o commit do pull request); sem ele, o que depende disso nao sai. */
  githubApiUrl?: string | undefined;
  openKeys: OpenRunKeys;
  /** Os servidores de `config/mcp.json`, pelo nome. */
  servers: ReadonlyMap<string, McpServerSpec>;
  logger: LogSink;
  pollMs?: number;
  callTimeoutMs?: number;
  clock?: () => Date;
}

export interface ApprovedWrites extends WorkerFeature {
  /** Uma rodada inteira: da o prazo por perdido, pega os aprovados e espera o desfecho deles. */
  round(): Promise<void>;
}

interface Settlement {
  status: ExternalWriteSettlement;
  detail: string;
}

const failed = (detail: string): Settlement => ({ status: "failed", detail });
const UNKNOWN_DETAIL = "A chamada saiu e não houve resposta que dissesse se valeu. Confira no serviço antes de tentar de novo.";

export function createApprovedWrites(options: ApprovedWritesOptions): ApprovedWrites {
  const { requests, store, openKeys, servers, logger, clock = () => new Date() } = options;
  const callTimeoutMs = options.callTimeoutMs ?? CALL_TIMEOUT_MS;
  const continueDecided = createContinuations({ requests, store, reserve: options.reserve, logger, clock });
  const stopping = new AbortController();
  const running = new Set<Promise<void>>();
  let executing = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  const warn = (what: string, error: unknown): void => logger.warn(`escrita aprovada: ${what}: ${maskSecrets(error instanceof Error ? error.message : String(error))}`);

  async function record(request: ClaimedExternalWrite, outcome: ExternalWriteEntry["outcome"]): Promise<void> {
    const { toolCallId, service, tool, operation, destination } = request;
    const payload = agentRunUpdateDataSchemas["external.write"].parse({
      toolCallId, service, tool, operation, ...(destination ? { destination } : {}), outcome, authorizedBy: "approval",
    });
    await store.log.append(request.runId, sanitizeEntries([{ type: "external.write", payload }]));
  }

  /** Conecta, registra o `sent` e chama. So o que acontece depois do `sent` pode ter chegado ao servico. */
  async function send(request: ClaimedExternalWrite, spec: McpServerSpec, key: string, keys: RunKeys): Promise<Settlement> {
    const resolved = resolveServer(spec, key);
    if (!resolved.ok) return failed("O serviço não está configurado neste servidor. Nada foi enviado.");
    const mcp = await loadPiMcp();
    const refusal = async (error: unknown) =>
      error instanceof mcp.McpHttpError && error.status === 401 ? await keys.refused(request.service) : undefined;
    const reason = (text: string): string => maskSecrets(keys.mask.text(text)).slice(0, DETAIL_CHARS);
    const client = new mcp.McpClient({ name: "braid-worker", version: "1.0.0", connectTimeoutMs: CONNECT_TIMEOUT_MS, requestTimeoutMs: callTimeoutMs });
    try {
      try {
        await client.connect(new mcp.StreamableHttpTransport({ url: resolved.server.url, headers: resolved.server.headers, openGetStream: false, fetch: withoutRedirects }));
      } catch (error) {
        return failed((await refusal(error))?.message ?? `Não consegui falar com o serviço. Nada foi enviado. ${reason(String((error as Error).message))}`);
      }
      // Antes de sair: se o worker cair no meio, o log ja diz o que pode ter acontecido. Sem o registro, nao sai.
      try {
        await record(request, "sent");
      } catch (error) {
        warn("o log da execução não gravou", error);
        return failed("Não consegui registrar a chamada no log da execução. Nada foi enviado.");
      }
      try {
        const result = await client.callTool(request.tool, JSON.parse(request.args) as Record<string, unknown>, { signal: stopping.signal });
        const text = reason(((result.content ?? []) as { type: string; text?: string }[]).flatMap((block) => (block.type === "text" ? [block.text ?? ""] : [])).join("\n"));
        return result.isError === true ? failed(text || "O serviço recusou a ação.") : { status: "done", detail: text };
      } catch (error) {
        const refused = await refusal(error);
        if (refused) return failed(refused.message);
        // So a recusa que o servico disse e certeza de que nada valeu; o resto (prazo, queda, 5xx) nao se sabe.
        const answered = error instanceof mcp.McpError || (error instanceof mcp.McpHttpError && error.status >= 400 && error.status < 500);
        return answered ? failed(reason(String((error as Error).message))) : { status: "unknown", detail: UNKNOWN_DETAIL };
      }
    } finally {
      await client.close().catch(() => undefined);
    }
  }

  async function run(request: ClaimedExternalWrite): Promise<Settlement> {
    const { userId, service, tool, args, pinned } = request;
    if (requestDigest({ userId, service, tool, args, pinned }) !== request.digest) {
      return failed("O pedido gravado não confere com o que foi aprovado. Nada foi enviado.");
    }
    // So o tipo da ferramenta, que o catalogo sabe sem consultar o servico.
    if (catalogOf(service, { refused: () => Promise.resolve(undefined) })?.kindOf(tool) === "never") return failed("Esta ação não pode ser feita pelo agente. Nada foi enviado.");
    const spec = [...servers.values()].find((server) => server.vaultKey === service);
    if (!spec) return failed("O serviço não está configurado neste servidor. Nada foi enviado.");
    const keys = openKeys({ userId });
    try {
      // A chave de agora, nunca uma guardada com o pedido.
      const key = await keys.get(spec.vaultKey as string);
      if (!key) return failed("Você não tem mais uma chave deste serviço salva. Nada foi enviado.");
      const catalog = catalogOf(service, { githubApiUrl: options.githubApiUrl, token: key, refused: () => keys.refused(service), signal: stopping.signal });
      const changed = await catalog?.changed?.(tool, JSON.parse(args) as Record<string, unknown>, pinned ? (JSON.parse(pinned) as PinnedState) : undefined);
      if (changed) return failed(`${changed} Nada foi enviado.`);
      return await send(request, spec, key, keys);
    } catch (error) {
      // So o que e de antes da chamada chega aqui: a chave recusada ou que nao abre.
      if (error instanceof VaultKeyRefusedError) return failed(error.message);
      warn("a chamada não saiu", error);
      return failed("Não consegui preparar a chamada. Nada foi enviado.");
    } finally {
      keys.dispose();
    }
  }

  async function execute(request: ClaimedExternalWrite): Promise<void> {
    const { status, detail } = await run(request);
    await requests.settle({ id: request.id, claim: request.claim, status, detail, now: clock() });
    // O desfecho desconhecido fica no `sent` do log: e o que ele quer dizer.
    if (status !== "unknown") await record(request, status).catch(() => undefined);
  }

  /** Tira de cena o que nao pode mais rodar e devolve os aprovados cuja execucao ja acabou. */
  async function sweep(now: Date): Promise<string[]> {
    await requests.expirePending(now);
    await requests.abandonExpired(now);
    const runs = new Map<string, AgentRun | undefined>();
    const ready: string[] = [];
    for (const request of await requests.listOpen()) {
      if (!runs.has(request.runId)) runs.set(request.runId, await store.runs.get(request.runId, request.userId));
      const run = runs.get(request.runId);
      const detail = voidedRequestDetail(run);
      if (detail) await requests.invalidate({ id: request.id, detail, now });
      else if (request.status === "approved" && run && !isOpenAgentRun(run.status)) ready.push(request.id);
    }
    return ready;
  }

  async function round(): Promise<void> {
    if (stopping.signal.aborted) return;
    const now = clock();
    const ids = await sweep(now);
    const claimed = await requests.claimApproved({ now, leaseUntil: new Date(now.getTime() + LEASE_MS), limit: CONCURRENCY - executing, ids });
    executing += claimed.length;
    await Promise.all(
      claimed.map((request) =>
        execute(request)
          .catch((error: unknown) => warn("o desfecho não foi gravado", error))
          .finally(() => (executing -= 1)),
      ),
    );
    if (!stopping.signal.aborted) await continueDecided();
  }

  const tick = (): void => {
    const work = round()
      .catch((error: unknown) => warn("a rodada falhou", error))
      .finally(() => running.delete(work));
    running.add(work);
  };

  return {
    name: "approved-writes",
    round,
    start() {
      timer = setInterval(tick, options.pollMs ?? DEFAULT_POLL_MS);
      timer.unref();
      tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
      // A chamada no ar e interrompida: o desfecho dela nao se sabe.
      stopping.abort();
      await Promise.all(running);
    },
  };
}
