/**
 * A execucao de um pedido gratis no worker (spec #436, ADR 0068). Quem diz que ela e gratis e o **registro de uso** que a API
 * gravou junto com a execucao: o worker nunca decide isso de novo, entao a chave do app so paga o que foi contado.
 */
import { FREE_REQUEST_MAX_STEPS, type JobContext, type ResolvedModel, resolveFreeModel, RunFailedError } from "@repo/agents";

export const FREE_UNAVAILABLE_CODE = "free_unavailable";
export const FREE_STEP_LIMIT_CODE = "free_step_limit";

export interface FreeUsageOptions {
  /** `FREE_MODEL_API_KEY`, lida pela config do worker. Sem ela o pedido registrado como gratis falha. */
  apiKey?: string | undefined;
  /** So dos testes: o modelo roteirizado, que recebe a chave como o pi a receberia. */
  resolveModel?: typeof resolveFreeModel;
}

export interface FreeRun {
  /** O modelo do registro: o `FREE_MODEL` de quando o pedido nasceu. */
  readonly model: string;
  /** Aborta, com o motivo, quando o pedido passa do teto de passos: entra no sinal do laco do agente. */
  readonly signal: AbortSignal;
  /** O modelo com a chave do app. Cada chamada dele conta um passo, a nao ser com `step: false` (o titulo e o resumo). */
  resolve(options?: { step?: boolean }): Promise<ResolvedModel>;
}

const stepLimit = () =>
  new RunFailedError(
    `${FREE_STEP_LIMIT_CODE}: O pedido grátis chegou ao limite de ${FREE_REQUEST_MAX_STEPS} passos do agente e foi encerrado. Peça em partes menores ou salve a chave de um provedor em Configurações → Provedores.`,
    false,
  );

/**
 * A execucao gratis do job; `undefined` quando o registro dela nao e `free`. `hide` poe a chave do app na mascara da execucao,
 * antes de qualquer chamada.
 */
export async function openFreeRun(
  job: Pick<JobContext, "store" | "run">,
  options: FreeUsageOptions,
  hide: (value: string) => void,
): Promise<FreeRun | undefined> {
  const { store, run } = job;
  const record = await store.usage.get(run.id);
  const model = record?.credential === "free" ? record.model : null;
  if (!model) return undefined;
  const ceiling = new AbortController();
  const resolveModel = options.resolveModel ?? resolveFreeModel;

  return {
    model,
    signal: ceiling.signal,
    async resolve({ step = true } = {}) {
      const apiKey = options.apiKey;
      if (!apiKey) {
        throw new RunFailedError(`${FREE_UNAVAILABLE_CODE}: O uso grátis está indisponível agora. Salve a chave de um provedor em Configurações → Provedores.`, false);
      }
      hide(apiKey);
      const resolved = await resolveModel(model, { apiKey });
      if (!step) return resolved;
      const streamFn: ResolvedModel["streamFn"] = async (wanted, context, streamOptions) => {
        if (!(await store.usage.takeStep(run.id, FREE_REQUEST_MAX_STEPS))) {
          const reason = stepLimit();
          ceiling.abort(reason);
          throw reason;
        }
        return resolved.streamFn(wanted, context, streamOptions);
      };
      return { model: resolved.model, streamFn };
    },
  };
}
