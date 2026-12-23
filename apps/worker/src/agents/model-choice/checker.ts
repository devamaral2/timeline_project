/**
 * O modelo que confere o conteudo de fora (spec #509), na porta do modelo barato: o do Verificador da pessoa quando ela
 * escolheu um do OpenRouter, com a chave dela; senao, e tambem quando ele nao responde, o do app. As instrucoes, a lista de
 * respostas e as condicoes de privacidade da porta sao as mesmas nos dois: aqui so mudam o modelo e a chave. Imagem vai sempre
 * ao modelo de visao do app.
 */
import { ROUTER_MODEL_PROVIDER } from "@repo/agents";
import type { ChoiceCompletion, ChoiceRequest, ChoiceResult } from "@repo/routing";
import { createFreeModel } from "../free-model/free-model";
import type { RunKeys } from "../run-keys/run-keys";
import type { PersonModels } from "./person-models";

export function checkerModel(options: { models: PersonModels; freeModel?: ChoiceCompletion | undefined }, userId: string, keys: RunKeys): ChoiceCompletion {
  const app = options.freeModel ?? createFreeModel();

  async function read(): Promise<{ model: string; apiKey: string } | undefined> {
    const wanted = (await options.models.backstage(userId, "checker"))?.model;
    if (wanted?.provider !== ROUTER_MODEL_PROVIDER) return undefined;
    // So com o modelo no catalogo e a chave em vigor a chave e pedida ao cofre: pedir uma recusada derruba a execucao.
    if (!(await options.models.decide(userId, undefined, wanted)).ok) return undefined;
    const apiKey = await keys.get(ROUTER_MODEL_PROVIDER, { modelProvider: "OpenRouter" });
    return apiKey ? { model: wanted.model, apiKey } : undefined;
  }

  // Lido na primeira conferencia e valido ate o fim da execucao; o que nao se le deixa a conferencia com o modelo do app.
  let person: ReturnType<typeof read> | undefined;

  return async <C extends string>(request: ChoiceRequest<C>): Promise<ChoiceResult<C>> => {
    if (request.images?.length) return app(request);
    person ??= read().catch(() => undefined);
    const own = await person;
    if (!own) return app(request);
    const result = await app({ ...request, ...own });
    if (!("reason" in result) || result.reason === "cancelled") return result;
    // Chave recusada e falta de provedor nao mudam ate o fim da execucao: as partes seguintes vao direto ao do app.
    if (result.reason === "key_refused" || result.reason === "no_provider") person = Promise.resolve(undefined);
    return app(request);
  };
}
