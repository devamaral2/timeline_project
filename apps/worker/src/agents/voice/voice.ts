import { sanitizeEntries } from "@repo/sanitizer";
import { type JobContext, type JobHandler, RunCancelledError, RunFailedError } from "@repo/agents";
import { type AgentsStore, runOriginPort } from "@repo/agents/store";
import { agentRunUpdateDataSchemas, parseAgentRunPayload } from "@repo/contracts/agent-runs";
import {
  AgentWorkspace,
  ArtifactValidationError,
  type PlaceResolver,
  ProjectNotFoundError,
  TaskValidationError,
} from "@repo/domain";
import {
  SqliteArtifactRepository,
  SqliteEntityBatchWriter,
  SqliteProjectQuery,
  SqliteTaskCardQuery,
  SqliteTaskRepository,
  SqliteWorkoutCatalog,
} from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { parseSpokenCommand, toRunUpdate, type VoiceCommand, voiceCommandSchema } from "@repo/voice";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { structuredCompletionFor } from "../structured-completion/structured-completion";
import { createVoiceTask, type VoiceTaskDependencies } from "./create-voice-task";

/** O tipo de execucao e de job da fala: e por ele que o worker acha este handler. */
export const VOICE_KIND = "voice";

/** O fuso em que "as seis da manha" e "daqui a pouco" valem: o das tarefas do produto. */
export const VOICE_TIME_ZONE = "America/Sao_Paulo";

/** O orcamento da chamada ao modelo que classifica a frase (com as repeticoes do runtime). */
const PARSE_TIMEOUT_MS = 60_000;
const PAGE = 500;

export interface VoiceHandlerOptions extends PersonRunOptions {
  /** O `app.db`: a tarefa que a fala descreve nasce nele. */
  appDatabase: SqliteDatabase;
  /** Troca o lugar dito pelo endereco de um lugar que existe. Sem ele, o local fica como foi dito. */
  places?: PlaceResolver;
  timeoutMs?: number;
}

/** Quem pediu para parar (cancelamento, lease perdido, desligamento) interrompe antes de gravar: o motivo e o do `signal`. */
function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new RunCancelledError();
}

/** Um erro de validacao do dominio nao muda numa nova tentativa: a execucao falha com a razao. */
function domainFailure(error: unknown): unknown {
  if (error instanceof ArtifactValidationError || error instanceof TaskValidationError || error instanceof ProjectNotFoundError) {
    return new RunFailedError(error.message, false);
  }
  return error;
}

/**
 * O comando que uma tentativa anterior ja entendeu e gravou (`voice.parsed`), de volta na forma de `@repo/voice`. E o ponto de
 * retomada do fluxo: a nova tentativa nao chama o modelo outra vez (que poderia entender outra coisa, e as chaves de
 * idempotencia da tarefa e do artefato deixariam de bater) nem grava outra atualizacao.
 */
async function recordedCommand(store: AgentsStore, runId: string): Promise<VoiceCommand | undefined> {
  for (let afterSeq = 0; ; ) {
    const page = await store.log.read(runId, { afterSeq, limit: PAGE });
    for (const entry of page) {
      if (entry.type !== "voice.parsed") continue;
      const parsed = agentRunUpdateDataSchemas["voice.parsed"].safeParse(entry.payload);
      const command = parsed.success
        ? voiceCommandSchema.safeParse({ ...parsed.data.command, modelName: parsed.data.model, latencyMs: parsed.data.latencyMs })
        : undefined;
      if (!command?.success) throw new RunFailedError("The voice.parsed update of the run is not a valid command", false);
      return command.data;
    }
    if (page.length < PAGE) return undefined;
    afterSeq = page[page.length - 1]?.seq ?? afterSeq;
  }
}

/**
 * O handler do fluxo de voz: a fala vira o comando (`parseSpokenCommand` sobre o `completeStructured`), o comando fica no log
 * da execucao (`voice.parsed`, o ponto de retomada) e a tarefa de pessoa nasce em `app.db` ligada a execucao
 * (`created_by_run_id` e a chave de idempotencia). "Agora" e o instante em que a execucao foi aceita: a espera na fila nao muda
 * o horario da tarefa. Cancelar antes da gravacao nao grava nada; a gravacao e uma transacao so.
 */
export function createVoiceHandler(options: VoiceHandlerOptions): JobHandler {
  const { appDatabase } = options;
  const batchWriter = new SqliteEntityBatchWriter(appDatabase);
  const projects = new SqliteProjectQuery(appDatabase);
  const dependencies: VoiceTaskDependencies = {
    workspace: new AgentWorkspace({
      tasks: new SqliteTaskRepository(appDatabase),
      artifacts: new SqliteArtifactRepository(appDatabase),
      taskCards: new SqliteTaskCardQuery(appDatabase),
      projects,
      batchWriter,
    }),
    batchWriter,
    workouts: new SqliteWorkoutCatalog(appDatabase),
    projects,
  };

  async function understand(context: JobContext, transcript: string): Promise<VoiceCommand> {
    const { store, run, fence } = context;
    return withPersonModel(options, context, async ({ model, signal }) => {
      const complete = structuredCompletionFor({
        model,
        store,
        runId: run.id,
        fence,
        signal,
        timeoutMs: options.timeoutMs ?? PARSE_TIMEOUT_MS,
      });
      const command = await parseSpokenCommand(transcript, { complete, now: run.createdAt, timeZone: VOICE_TIME_ZONE });
      await store.log.append(run.id, sanitizeEntries([toRunUpdate(command)]), fence);
      return command;
    });
  }

  return async (context) => {
    const { store, run, fence, signal } = context;
    const payload = parseAgentRunPayload(VOICE_KIND, run.payload);
    if (!payload?.success) {
      throw new RunFailedError(`The voice payload is invalid: ${payload ? payload.error.message : "unknown kind"}`, false);
    }
    const { transcript } = payload.data as { transcript: string };
    refuseSensitiveData(transcript);

    const command = (await recordedCommand(store, run.id)) ?? (await understand(context, transcript));
    throwIfAborted(signal);

    // O lugar citado na fala e procurado no mapa; sem lugar citado, a tarefa nasce sem local.
    const said = command.place?.trim();
    const location = said ? ((await options.places?.resolve(said)) ?? said) : undefined;
    throwIfAborted(signal);

    try {
      const created = await createVoiceTask(dependencies, {
        userId: run.userId,
        runId: run.id,
        origin: await runOriginPort(store.runs, run.id, run.userId).current(),
        projectId: run.projectId ?? undefined,
        transcript,
        command,
        location,
        timeZone: VOICE_TIME_ZONE,
      });
      await storeRunUpdates({ store, runId: run.id, fence }).recordTouched({
        runId: run.id,
        toolCallId: "voice",
        entities: created.touched,
      });
      return { taskId: created.taskId };
    } catch (error) {
      throw domainFailure(error);
    }
  };
}
