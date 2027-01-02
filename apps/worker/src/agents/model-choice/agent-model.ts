/**
 * O modelo proprio de um agente (spec #509): a decisao e a `decideModel` de sempre, com a escolha do agente na frente, e a
 * falha diz o nome dele. Nunca ha outro modelo no lugar, nem a chave do app.
 */
import { type ModelDecision, modelDecisionError, RunFailedError } from "@repo/agents";
import type { RunKeys } from "../run-keys/run-keys";

const CODE_PREFIX = /^model_[a-z_]+: /;

/** O erro de modelo com o nome do agente depois do `<codigo>: `, na mesma classe; qualquer outro erro segue como veio. */
export function namingAgent(error: unknown, name: string): unknown {
  if (!(error instanceof RunFailedError)) return error;
  const code = CODE_PREFIX.exec(error.message)?.[0];
  if (code) error.message = `${code}Agente ${name}: ${error.message.slice(code.length)}`;
  return error;
}

/**
 * As chaves da execucao para o modelo proprio de um agente: o que derruba a execucao no meio da chamada (nenhum provedor sem
 * coleta de dados, o computador que parou) diz o nome dele.
 */
export const keysNaming = (keys: RunKeys, name: string): RunKeys => ({
  ...keys,
  lost: (error) => {
    namingAgent(error, name);
    return keys.lost(error);
  },
});

/** Por que o agente nao pode responder com o modelo dele; `undefined` quando pode. */
export function agentModelFailure(name: string, decision: ModelDecision): RunFailedError | undefined {
  const failure = modelDecisionError(decision);
  return failure === undefined ? undefined : (namingAgent(new RunFailedError(failure, false), name) as RunFailedError);
}
