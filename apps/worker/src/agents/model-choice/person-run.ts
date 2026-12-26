/**
 * O **ponto unico** em que as execucoes que nao sao conversa resolvem o modelo (spec #434, ticket #480): tarefa agendada,
 * fala, edicao de item e de arquivo do agente, alimento, formatacao de transcricao, guia de conexao e execucao avulsa. A
 * decisao e a `decideModel` do padrao da pessoa (com a escolha do pedido por cima) e a chamada sai com a chave dela, aberta so
 * aqui no worker. Nada le modelo nem chave do ambiente.
 *
 * **Uso gratis (spec #436, ADR 0068):** quem diz que a execucao e gratis e o registro de uso que nasceu com ela (ou o da
 * execucao que a paga); o worker nao decide de novo. So entao a chamada sai no modelo do app, com a chave dele e o teto de
 * passos. Sem esse registro, quem nao tem chave recebe o erro proprio e a chave do app nunca e usada. O registro `admin` (#492) usa
 * a chave do app do mesmo jeito, sem teto de passos e conferido de novo no auth fora do `FREE_MODEL` (`openFreeRun`).
 */
import {
  DEFAULT_EFFORT,
  type JobContext,
  type ModelChoice,
  modelDecisionError,
  type ResolvedModel,
  RunFailedError,
} from "@repo/agents";
import type { ChoiceCompletion } from "@repo/routing";
import { type FreeUsageOptions, openFreeRun } from "../free-usage/free-run";
import { type OpenRunKeys, type RunKeys, usingRunKeys } from "../run-keys/run-keys";
import type { PersonModels } from "./person-models";

export interface PersonRunOptions {
  models: PersonModels;
  openKeys: OpenRunKeys;
  /**
   * O modelo barato da conferencia de conteudo (`agents/injection-guard`): o texto de terceiros que a execucao vai ler (transcricao,
   * guia de conexao, conteudo guardado no app) passa por ele antes do modelo da pessoa. Sem ele, a porta sem chave: o conteudo
   * fica retido e a execucao falha.
   */
  freeModel?: ChoiceCompletion | undefined;
  /** O uso gratis: a chave do app, para as execucoes registradas como gratis. */
  freeUsage?: FreeUsageOptions | undefined;
}

export interface PersonRun {
  /** O modelo do pi ja com a chave da pessoa. */
  model: ResolvedModel;
  /** A escolha que vale: e ela que assina o artefato e o custo da execucao. */
  choice: ModelChoice;
  keys: RunKeys;
  /** O do job mais o da porta: a primeira recusa da chave aborta a chamada ao modelo, com o motivo. */
  signal: AbortSignal;
}

/**
 * A decisao sem abrir chave nenhuma; sem modelo que dê para usar, `RunFailedError` sem nova tentativa com o `code` proprio
 * (`model_key_missing`, `model_key_refused`, `model_retired`) no comeco.
 */
export async function decidePersonModel(models: PersonModels, userId: string, conversation?: ModelChoice): Promise<ModelChoice> {
  const decision = await models.decide(userId, conversation);
  if (decision.ok && decision.credential.owner === "person") return decision.choice;
  throw new RunFailedError(modelDecisionError(decision) ?? "There is no model for this run", false);
}

/**
 * Roda `work` com o modelo de quem pediu a execucao (`run.userId`) e a chave dela na memoria so ate ele acabar: o resultado e o
 * erro saem mascarados. `conversation` e a escolha que o pedido traz, quando traz. `payingRunId` e a execucao que leva o
 * registro de uso, quando nao e a do job.
 */
export async function withPersonModel<T>(
  options: PersonRunOptions,
  job: Pick<JobContext, "run" | "signal" | "store">,
  work: (person: PersonRun) => Promise<T>,
  conversation?: ModelChoice,
  payingRunId: string = job.run.id,
): Promise<T> {
  const credential = (await job.store.usage.get(payingRunId))?.credential;
  if (credential === "free" || credential === "admin") return withFreeModel(options, job, work, conversation, payingRunId);
  const choice = await decidePersonModel(options.models, job.run.userId, conversation);
  const keys = options.openKeys(job.run);
  return usingRunKeys(keys, async () => {
    const model = await options.models.resolve({ provider: choice.provider, model: choice.model }, keys);
    return work({ model, choice, keys, signal: AbortSignal.any([job.signal, keys.signal]) });
  });
}

/** O pedido gratis ou do administrador: o modelo do registro, com a chave do app. O teto de passos falha a execucao com o motivo dele. */
async function withFreeModel<T>(
  options: PersonRunOptions,
  job: Pick<JobContext, "run" | "signal" | "store">,
  work: (person: PersonRun) => Promise<T>,
  conversation: ModelChoice | undefined,
  payingRunId: string,
): Promise<T> {
  const keys = options.openKeys(job.run);
  return usingRunKeys(keys, async () => {
    const free = await openFreeRun(job, options.freeUsage ?? {}, (value) => keys.hide(value), payingRunId);
    if (!free) throw new RunFailedError("The free run has no model in its usage record", false);
    const model = await free.resolve();
    const choice = { provider: model.model.provider, model: free.model, effort: conversation?.effort ?? DEFAULT_EFFORT };
    try {
      const done = await work({ model, choice, keys, signal: AbortSignal.any([job.signal, keys.signal, free.signal]) });
      free.signal.throwIfAborted();
      return done;
    } catch (error) {
      free.signal.throwIfAborted();
      throw error;
    }
  });
}
