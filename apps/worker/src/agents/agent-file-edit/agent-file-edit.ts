import { sanitizeEntries } from "@repo/sanitizer";
import { AgentFileNotFoundError, AgentFilesService } from "@repo/agent-files";
import {
  isCatalogProvider,
  type JobContext,
  type JobHandler,
  LeaseLostError,
  RunFailedError,
  runAgent,
  WorkerShutdownError,
} from "@repo/agents";
import type { AgentsStore } from "@repo/agents/store";
import { agentRunUpdateDataSchemas, type AgentRunUpdateType, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import { type AgentFileData, isAgentFileArtifactType } from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import type { IsAdmin } from "../auth-internal/admin-check";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { withRunKeys } from "../run-keys/run-keys";
import { createAgentFilesCapability } from "./agent-files-capability";
import { AGENT_FILE_EDIT_INSTRUCTIONS, agentFileEditPrompt } from "./instructions";

/** O tipo de execucao e de job do pedido de alteracao de um arquivo de skill ou de agente: e por ele que o worker acha este handler. */
export const AGENT_FILE_EDIT_KIND = "agent-file-edit";

/** A frase de andamento: o rotulo do que o agente faz primeiro (ADR 0005, decisao 6). */
export const AGENT_FILE_EDIT_PROGRESS = "Avaliando o impacto da mudanca";

export interface AgentFileEditHandlerOptions extends PersonRunOptions {
  /** O `app.db`: o artefato que aponta para o arquivo mora nele (o reconciliador da API o mantem). */
  appDatabase: SqliteDatabase;
  /** A pasta das skills e dos agentes (`AGENT_FILES_DIR`), lida a cada execucao. Padrao: o ambiente do processo. */
  filesDir?: () => string | undefined;
  /**
   * A pergunta ao auth "esta pessoa e administradora agora?" (`auth-internal/admin-check`), feita a cada execucao: so quem tem o papel
   * `admin` edita a configuracao do agente (#461). Sem ela, ninguem edita.
   */
  isAdmin?: IsAdmin | undefined;
  maxTurns?: number;
}

type Outcome = "edited" | "declined";

/** O que a execucao devolve: o que o agente disse e se o arquivo mudou. `text` e o que o pedido mostra como resposta. */
interface AgentFileEditResult {
  outcome: Outcome;
  path: string;
  text: string;
}

const refuse = (message: string) => new RunFailedError(message, false);

/**
 * O handler `agent-file-edit` (`POST /api/ai/config/edit-request`, ADR 0005 decisao 6): quem administra pede uma mudanca num arquivo de
 * skill ou de agente, e o modelo geral a faz com a capability `agent-files`, confinada a `AGENT_FILES_DIR`: le o arquivo e os que
 * dependem dele, avalia o impacto e so entao edita, ou recusa e explica o risco. A edicao guarda o texto anterior em `.backups/`
 * antes de gravar; o artefato `skill`/`agent` que aponta para o arquivo e atualizado pelo reconciliador da API, que le a pasta, e
 * aqui so se registra que a execucao o tocou (`entity.touched`).
 *
 * Repetir e seguro: a transcricao do agente e retomada (a edicao ja gravada nao se repete: o mesmo texto nao grava de novo nem
 * guarda outro backup), e o hash do arquivo antes da primeira tentativa fica nos metadados da execucao para decidir, em
 * qualquer tentativa, se o arquivo foi mudado por ela.
 */
export function createAgentFileEditHandler(options: AgentFileEditHandlerOptions): JobHandler {
  const artifacts = new SqliteArtifactRepository(options.appDatabase);
  const filesDir = options.filesDir ?? (() => process.env.AGENT_FILES_DIR);

  return async (context: JobContext): Promise<AgentFileEditResult> => {
    const { store, run, fence, signal } = context;
    const parsed = parseAgentRunPayload(AGENT_FILE_EDIT_KIND, run.payload);
    if (!parsed?.success) throw refuse(`The agent-file-edit payload is invalid: ${parsed ? parsed.error.message : "unknown kind"}`);
    const { path, request } = parsed.data as { path: string; request: string };
    refuseSensitiveData(request);

    // So quem administra altera a configuracao do agente (#461), como na rota; o papel vem do auth e a duvida e "nao".
    if (!options.isAdmin || !(await options.isAdmin(run.userId))) throw refuse("Only an administrator edits the skill and agent files");
    const dir = filesDir();
    if (!dir) throw refuse("AGENT_FILES_DIR is not set in the worker environment: there is no folder of skill and agent files to edit");

    const files = new AgentFilesService(dir, { pollMs: 0 });
    await files.start();
    try {
      const hashOf = () => files.entries().find((entry) => entry.path === path)?.hash;
      try {
        files.read(path);
      } catch (error) {
        if (error instanceof AgentFileNotFoundError) throw refuse(`${path} is not a skill or agent file of the folder`);
        throw error;
      }

      // O arquivo como estava antes de a primeira tentativa mexer nele: a prova de que uma tentativa posterior nao precisa editar.
      const known = (run.meta as { agentFile?: { path?: string; hashBefore?: string } }).agentFile;
      let hashBefore = known?.path === path ? known.hashBefore : undefined;
      if (!hashBefore) {
        hashBefore = hashOf() ?? "";
        await store.runs.setMeta(run.id, { agentFile: { path, hashBefore } });
      }

      const log = updatesWriter(context);
      await log.once("progress", { text: AGENT_FILE_EDIT_PROGRESS });

      const capability = createAgentFilesCapability({ files, editable: [path] });
      const recordTouched = async () => {
        await files.reload();
        if (hashOf() === hashBefore) return false;
        await touchArtifact(path, run.userId, context);
        return true;
      };

      return await withPersonModel(options, context, async ({ model, choice, keys, signal: modelSignal }) => {
        let result: Awaited<ReturnType<typeof runAgent>>;
        try {
          const setup = {
            model: model.model,
            streamFn: model.streamFn,
            instructions: AGENT_FILE_EDIT_INSTRUCTIONS,
            capabilities: [capability],
            active: [capability.name],
            prompt: agentFileEditPrompt(path, request),
          };
          result = await runAgent({ ...withRunKeys(setup, keys), store, runId: run.id, fence, signal: modelSignal, maxTurns: options.maxTurns });
        } catch (error) {
          // Editou e a execucao caiu depois (cancelada, o provedor): o arquivo mudou, e o registro nao pode faltar. Sem o job nao se grava.
          if (!(error instanceof LeaseLostError || error instanceof WorkerShutdownError)) await recordTouched().catch(() => undefined);
          throw error;
        }

        const edited = await recordTouched();
        const { provider, model: modelName } = choice;
        if (isCatalogProvider(provider)) {
          await log.once("usage", {
            provider,
            model: modelName,
            inputTokens: result.usage.input,
            outputTokens: result.usage.output,
            costUsd: result.usage.cost,
          });
        }
        return { outcome: edited ? ("edited" as const) : ("declined" as const), path, text: result.text };
      });
    } finally {
      files.stop();
    }
  };

  /** O artefato `skill`/`agent` que aponta para o arquivo, entre os do dono: tocado, ele segue o arquivo pelo reconciliador da API. */
  async function touchArtifact(path: string, userId: string, context: JobContext): Promise<void> {
    const found = (await artifacts.listByUserId(userId, { types: ["skill", "agent"] })).find(
      (artifact) => isAgentFileArtifactType(artifact.type) && (artifact.data as AgentFileData).path === path,
    );
    if (!found) return;
    await storeRunUpdates({ store: context.store, runId: context.run.id, fence: context.fence }).recordTouched({
      runId: context.run.id,
      toolCallId: "agent-file-edit",
      entities: [{ kind: "artifact", id: found.id, artifactType: found.type, operation: "update", linkedTo: [] }],
    });
  }
}

/** Grava uma atualizacao da execucao, conferida contra o contrato, uma vez so: a repeticao do job nao a acrescenta de novo. */
function updatesWriter({ store, run, fence }: JobContext) {
  return {
    async once<T extends AgentRunUpdateType>(type: T, data: unknown): Promise<void> {
      const parsed = agentRunUpdateDataSchemas[type].safeParse(data);
      if (!parsed.success) throw new Error(`Invalid "${type}" update: ${parsed.error.message}`);
      if (!(await hasUpdate(store, run.id, type))) await store.log.append(run.id, sanitizeEntries([{ type, payload: parsed.data }]), fence);
    },
  };
}

const PAGE = 500;

/** O log da execucao tem uma atualizacao deste tipo? Le todas as paginas: numa execucao longa o `usage` fica depois da primeira. */
async function hasUpdate(store: AgentsStore, runId: string, type: string): Promise<boolean> {
  for (let afterSeq = 0; ; ) {
    const page = await store.log.read(runId, { afterSeq, limit: PAGE });
    if (page.some((entry) => entry.type === type)) return true;
    if (page.length < PAGE) return false;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}
