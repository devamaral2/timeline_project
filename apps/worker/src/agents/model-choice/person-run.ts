/**
 * O **ponto unico** em que as execucoes que nao sao conversa resolvem o modelo (spec #434, ticket #480): tarefa agendada,
 * fala, edicao de item e de arquivo do agente, alimento, formatacao de transcricao, guia de conexao e execucao avulsa. A
 * decisao e a `decideModel` do padrao da pessoa (com a escolha do pedido por cima) e a chamada sai com a chave dela, aberta so
 * aqui no worker. Nada le modelo nem chave do ambiente.
 *
 * **Uso gratis (#491):** nenhum destes caminhos tem uso gratis ainda, por isso a decisao sai sem `free`: quem nao tem chave
 * recebe o erro proprio e a chave do app nunca e usada. O ramo gratis entra aqui (o worker le `store.usage` e nunca decide de
 * novo); a vaga e reservada antes, onde cada execucao **nasce**.
 */
import {
  type JobContext,
  type ModelChoice,
  modelDecisionError,
  type ResolvedModel,
  RunFailedError,
} from "@repo/agents";
import { type OpenRunKeys, type RunKeys, usingRunKeys } from "../run-keys/run-keys";
import type { PersonModels } from "./person-models";

export interface PersonRunOptions {
  models: PersonModels;
  openKeys: OpenRunKeys;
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
 * erro saem mascarados. `conversation` e a escolha que o pedido traz, quando traz.
 */
export async function withPersonModel<T>(
  options: PersonRunOptions,
  job: Pick<JobContext, "run" | "signal">,
  work: (person: PersonRun) => Promise<T>,
  conversation?: ModelChoice,
): Promise<T> {
  const choice = await decidePersonModel(options.models, job.run.userId, conversation);
  const keys = options.openKeys(job.run);
  return usingRunKeys(keys, async () => {
    const model = await options.models.resolve({ provider: choice.provider, model: choice.model }, keys);
    return work({ model, choice, keys, signal: AbortSignal.any([job.signal, keys.signal]) });
  });
}
