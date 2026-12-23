/**
 * A execucao de um pedido gratis no worker (spec #436, ADR 0068). Quem diz que ela e gratis e o **registro de uso** que a API
 * gravou junto com a execucao: o worker nunca decide isso de novo, entao a chave do app so paga o que foi contado.
 *
 * **O administrador (#492):** o registro `admin` tambem usa a chave do app, com o modelo dele, sem vaga e sem teto de passos.
 * Antes de usar um modelo que nao e o `FREE_MODEL`, o worker pergunta de novo ao auth se a pessoa ainda e administradora; na
 * duvida (nao ha como perguntar, o auth falha ou diz que nao), a execucao falha e a chave do app nao sai.
 */
import {
  ADMIN_ONLY_MODEL_CODE,
  ADMIN_ONLY_MODEL_MESSAGE,
  FREE_REQUEST_MAX_STEPS,
  FREE_STEP_LIMIT_CODE,
  FREE_UNAVAILABLE_CODE,
  type FreeUsageSettings,
  type JobContext,
  type ResolvedModel,
  resolveFreeModel,
  RunFailedError,
} from "@repo/agents";

export interface FreeUsageOptions {
  /** `FREE_MODEL_API_KEY`, lida pela config do worker. Sem ela o pedido registrado como gratis falha. */
  apiKey?: string | undefined;
  /** O modelo e o total por pessoa: para os pedidos que o worker cria (o disparo agendado, a transcricao, o alimento). */
  settings?: FreeUsageSettings | undefined;
  /** So dos testes: o modelo roteirizado, que recebe a chave como o pi a receberia. */
  resolveModel?: typeof resolveFreeModel;
  /**
   * A pergunta ao auth "esta pessoa e administradora agora?" (`auth-internal/admin-check`). Sem ela, ninguem e administrador:
   * o registro `admin` com um modelo que nao e o `FREE_MODEL` falha.
   */
  isAdmin?: ((userId: string) => Promise<boolean>) | undefined;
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
    `${FREE_STEP_LIMIT_CODE}: O pedido grátis chegou ao limite de ${FREE_REQUEST_MAX_STEPS} passos do agente e foi encerrado. Peça em partes menores ou salve a chave de um provedor em Configurações → Modelos e agentes.`,
    false,
  );

/** Na duvida, pessoa comum: o auth precisa dizer `sim` agora. O motivo da falha e o mesmo que a API da a quem pede o modelo sem ser administrador. */
async function requireAdmin(userId: string, isAdmin: FreeUsageOptions["isAdmin"]): Promise<void> {
  let admin = false;
  try {
    admin = (await isAdmin?.(userId)) === true;
  } catch {
    admin = false;
  }
  if (!admin) throw new RunFailedError(`${ADMIN_ONLY_MODEL_CODE}: ${ADMIN_ONLY_MODEL_MESSAGE}`, false);
}

/**
 * A execucao gratis do job; `undefined` quando o registro dela nao e `free` nem `admin`. `hide` poe a chave do app na mascara da execucao,
 * antes de qualquer chamada. `recordId` e a execucao que leva o registro, quando nao e a do job (a formatacao e paga pela
 * transcricao).
 */
export async function openFreeRun(
  job: Pick<JobContext, "store" | "run">,
  options: FreeUsageOptions,
  hide: (value: string) => void,
  recordId: string = job.run.id,
): Promise<FreeRun | undefined> {
  const { store } = job;
  const record = await store.usage.get(recordId);
  const model = record?.credential === "free" || record?.credential === "admin" ? record.model : null;
  if (!record || !model) return undefined;
  const admin = record.credential === "admin";
  // O administrador nao tem teto de passos; fora do `FREE_MODEL` o papel e conferido de novo, agora, no auth.
  if (admin && model !== options.settings?.model) await requireAdmin(record.userId, options.isAdmin);
  const ceiling = new AbortController();
  const resolveModel = options.resolveModel ?? resolveFreeModel;

  return {
    model,
    signal: ceiling.signal,
    async resolve({ step = true } = {}) {
      const apiKey = options.apiKey;
      if (!apiKey) {
        throw new RunFailedError(`${FREE_UNAVAILABLE_CODE}: O uso grátis está indisponível agora. Salve a chave de um provedor em Configurações → Modelos e agentes.`, false);
      }
      hide(apiKey);
      const resolved = await resolveModel(model, { apiKey });
      if (!step || admin) return resolved;
      const streamFn: ResolvedModel["streamFn"] = async (wanted, context, streamOptions) => {
        if (!(await store.usage.takeStep(recordId, FREE_REQUEST_MAX_STEPS))) {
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
