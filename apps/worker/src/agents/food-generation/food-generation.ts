import { randomUUID } from "node:crypto";
import {
  type JobContext,
  type JobHandler,
  LeaseLostError,
  type ReserveUsage,
  RunCancelledError,
  RunFailedError,
  WorkerShutdownError,
} from "@repo/agents";
import { runOriginPort } from "@repo/agents/store";
import { parseAgentRunPayload } from "@repo/contracts/agent-runs";
import {
  artifactModelOf,
  calculateFoodTotals,
  type FoodData,
  type FoodGenerationPayload,
  type FoodItem,
  parseFoodData,
} from "@repo/domain";
import { SqliteArtifactRepository } from "@repo/domain/persistence";
import type { SqliteDatabase } from "@repo/sqlite";
import { parseFoodDescription } from "@repo/voice";
import { storeRunUpdates } from "../domain-capability/store-run-updates";
import { refuseSensitiveData } from "../sensitive-data/sensitive-data";
import { type PersonRunOptions, withPersonModel } from "../model-choice/person-run";
import { structuredCompletionFor } from "../structured-completion/structured-completion";

/** O tipo de execucao e de job da geracao dos nutrientes de um alimento: e por ele que o worker acha este handler. */
export const FOOD_GENERATION_KIND = "food-generation";

/** O orcamento da chamada ao modelo que estima a refeicao (com as repeticoes do runtime): a receita e mais longa que um comando. */
const ESTIMATE_TIMEOUT_MS = 120_000;

export interface FoodGenerationHandlerOptions extends PersonRunOptions {
  /** O `app.db`: o alimento pendente mora nele. */
  appDatabase: SqliteDatabase;
  /** Quem pagaria um pedido da pessoa: para o alimento criado sem pedido ao agente. Sem valor, ele nao usa o gratis. */
  reserve?: ReserveUsage | undefined;
  timeoutMs?: number;
}

type FinalOutcome = "completed" | "skipped" | "failed";

/** O que a execucao devolve: o que aconteceu com o alimento. */
interface FoodGenerationResult {
  outcome: FinalOutcome;
  artifactId: string;
}

/** Os dados do alimento cuja geracao falhou: sem itens, e o usuario o edita para tentar de novo. */
export const failedFoodData = (description: string): FoodData =>
  parseFoodData({ description, items: [], totals: calculateFoodTotals([]), generation: { status: "failed" } }, 1);

/**
 * A falha ja e definitiva? O cancelamento, o erro que repetir nao resolve e a ultima tentativa fecham o alimento como falho.
 * Um worker que perdeu o lease ou esta desligando nao decide nada: outro worker retoma a execucao do ponto em que ela esta.
 */
function isFinal(error: unknown, context: JobContext): boolean {
  const reason = context.signal.aborted ? context.signal.reason : undefined;
  if (error instanceof LeaseLostError || error instanceof WorkerShutdownError) return false;
  if (reason instanceof LeaseLostError || reason instanceof WorkerShutdownError) return false;
  if (error instanceof RunCancelledError || reason instanceof RunCancelledError) return true;
  if (error instanceof RunFailedError && !error.retryable) return true;
  return context.job.attempts >= context.job.maxAttempts;
}

/**
 * O calculo nao conta como pedido (spec #436): segue a credencial do pedido que criou o alimento. Sem pedido, usa o padrao da
 * pessoa e, sem chave, o gratis enquanto houver saldo, sem gastar. O registro coberto e o que autoriza a chave do app.
 */
async function coverFreeFood(reserve: ReserveUsage | undefined, { store, run }: JobContext, createdByRunId: string | undefined): Promise<void> {
  if (await store.usage.get(run.id)) return;
  const origin = createdByRunId ? await store.usage.get(createdByRunId) : undefined;
  let paid: { credential: "free" | "admin"; provider: string | null | undefined; model: string | null | undefined } | undefined;
  if (origin) {
    // O pedido do administrador (#492) cobre o calculo como o gratis, e o worker confere o papel de novo antes de o usar.
    if ((origin.credential === "free" || origin.credential === "admin") && origin.userId === run.userId) paid = { credential: origin.credential, provider: origin.provider, model: origin.model };
  } else {
    const usage = await reserve?.({ userId: run.userId });
    if (usage?.credential === "admin") paid = { credential: "admin", provider: usage.provider, model: usage.model };
    else if (usage?.credential === "free" && (await store.usage.freeUsed(run.userId)) < usage.limit) paid = usage;
  }
  if (!paid?.provider || !paid.model) return;
  await store.usage.cover({ runId: run.id, userId: run.userId, kind: run.kind, provider: paid.provider, model: paid.model, credential: paid.credential });
}

/**
 * O handler da geracao dos nutrientes (`food-generation`): le o alimento que nasceu pendente (conferindo dono, tipo, revisao,
 * descricao e nome), pede ao modelo os itens com calorias e a receita da descricao que o usuario escreveu, soma os totais e
 * grava o resultado no artefato so se ele ainda e o que foi pedido (`finishFoodGeneration`: a escrita confere tudo de novo
 * na transacao). O cancelamento e a falha definitiva fecham o alimento como `failed`: um alimento `pending` nao pode ser
 * editado, entao deixa-lo assim para sempre o trava.
 *
 * Cancelar: no legado o pedido de alimento recusava o cancelamento (409, `FoodCancelConflictError` na web), porque nada
 * mais calcularia o alimento. Aqui o handler suporta o cancelamento (o alimento fica `failed` e o usuario o edita), e a
 * recusa fica como regra da rota de compatibilidade (S21), que preserva o 409.
 */
export function createFoodGenerationHandler(options: FoodGenerationHandlerOptions): JobHandler {
  const foods = new SqliteArtifactRepository(options.appDatabase);

  return async (context) => {
    const { store, run, fence, signal } = context;
    const parsed = parseAgentRunPayload(FOOD_GENERATION_KIND, run.payload);
    if (!parsed?.success) {
      throw new RunFailedError(`The food-generation payload is invalid: ${parsed ? parsed.error.message : "unknown kind"}`, false);
    }
    const request = parsed.data as { artifactId: string; expectedRevision: number; name: string; description: string };
    const payload: FoodGenerationPayload = { ...request, userId: run.userId };
    const done = (outcome: FinalOutcome): FoodGenerationResult => ({ outcome, artifactId: payload.artifactId });
    // Os nutrientes que o modelo calcula herdam a classe da execucao (ADR 0082).
    const origins = runOriginPort(store.runs, run.id, run.userId);
    const finish = async (data: FoodData | null, model?: ReturnType<typeof artifactModelOf>) =>
      foods.finishFoodGeneration(payload, data, model, await origins.current());
    // O alimento tocado fica ligado a execucao; repetir a chamada (a retomada) nao acrescenta outra atualizacao.
    const recordTouched = () =>
      storeRunUpdates({ store, runId: run.id, fence }).recordTouched({
        runId: run.id,
        toolCallId: "food-generation",
        entities: [{ kind: "artifact", id: payload.artifactId, artifactType: "food", operation: "update", linkedTo: [] }],
      });

    const artifact = await foods.findById(payload.artifactId);
    const data = artifact?.data as FoodData | undefined;
    if (!artifact || artifact.userId !== payload.userId || artifact.type !== "food") return done("skipped");

    // A repeticao depois de a escrita ter acontecido (o retry, o worker que retoma): o alimento ja e o resultado desta execucao,
    // e a queda pode ter vindo antes de a execucao registrar o que tocou.
    if (
      artifact.revision === payload.expectedRevision + 1 &&
      data?.generation?.status === "completed" &&
      data.description === payload.description &&
      artifact.name === payload.name
    ) {
      await recordTouched();
      return done("completed");
    }
    if (artifact.revision !== payload.expectedRevision || data?.generation?.status !== "pending" || data.description !== payload.description || artifact.name !== payload.name) {
      // Ninguem espera nada deste alimento: o resultado diz que foi pulado, e nao se gasta uma chamada ao modelo.
      await finish(null);
      return done("skipped");
    }

    try {
      // A descricao e o que a pessoa escreveu (ou o que o agente tirou do que ela disse): confere antes de qualquer chamada, a que
      // renova credencial inclusive. A falha definitiva fecha o alimento como `failed`, que ela edita; pendente ele a travaria.
      refuseSensitiveData(payload.description, payload.name);
      // A descricao de um alimento `tool` vai ao modelo: a execucao passa a `tool` antes.
      if (artifact.origin === "tool") await origins.markOutsideRead();
      await coverFreeFood(options.reserve, context, artifact.createdByRunId);
      const estimate = await withPersonModel(options, context, async ({ model, signal: modelSignal }) => {
        const complete = structuredCompletionFor({
          model,
          store,
          runId: run.id,
          fence,
          signal: modelSignal,
          timeoutMs: options.timeoutMs ?? ESTIMATE_TIMEOUT_MS,
        });
        return parseFoodDescription(payload.description, { complete });
      });
      const items: FoodItem[] = estimate.items.map((item) => ({
        id: randomUUID(),
        name: item.food,
        portion: item.portion,
        approximateWeightGrams: item.approximateWeightGrams,
        caloriesKcal: item.caloriesKcal,
        macronutrients: { ...item.macronutrients },
      }));
      const generated = parseFoodData(
        {
          description: payload.description,
          ...(data.quantity ? { quantity: data.quantity } : {}),
          items,
          totals: calculateFoodTotals(items),
          recipe: estimate.recipe,
          nutritionSource: "model-estimate",
          generation: { status: "completed" },
        },
        1,
      );
      if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new RunCancelledError();

      const applied = await finish(generated, artifactModelOf(estimate.modelProvider, estimate.modelName));
      if (!applied) return done("skipped");
      await recordTouched();
      return done("completed");
    } catch (error) {
      // So na falha definitiva; o erro original sobe sempre, e a gravacao que falhar aqui nao o esconde.
      if (isFinal(error, context)) await finish(failedFoodData(payload.description)).catch(() => undefined);
      throw error;
    }
  };
}
