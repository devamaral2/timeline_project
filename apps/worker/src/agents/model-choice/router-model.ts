/**
 * O modelo do roteador que a pessoa escolheu (spec #434, ticket #481), nas portas do modelo barato: o roteador e o caminho
 * rapido do banco. A conferencia de conteudo externo nao passa por aqui: o modelo dela e o do Verificador (`checker`).
 *
 * Sem chave em vigor, ou com ela recusada, nada sai: a resposta e "sem resposta" com o motivo, e a chave do app nunca vai no
 * lugar. A chave so e pedida a porta `run-keys` quando o vault a tem em vigor, porque pedir uma recusada derruba a execucao.
 * Pelo mesmo motivo, uma recusa na hora da chamada (401 ou 403, que o OpenRouter tambem usa na moderacao) so vira o motivo
 * gravado: quem marca a chave como recusada e o modelo que a usar para a execucao.
 */
import { providerKeyStates, ROUTER_MODEL_PROVIDER } from "@repo/agents";
import { SqliteModelPreferenceStore, SqliteVaultKeyStore } from "@repo/domain/persistence";
import type { ChoiceCompletion, ChoiceRequest, ChoiceResult, SchemaCompletion, SchemaRequest, SchemaResult } from "@repo/routing";
import type { SqliteDatabase } from "@repo/sqlite";
import type { z } from "zod";
import type { RunKeys } from "../run-keys/run-keys";

export type RouterCredential =
  | { kind: "app" }
  | { kind: "person"; model: string; apiKey: string }
  | { kind: "unusable"; reason: "key_missing" | "key_refused" };

export async function readRouterCredential(input: { userId: string; appDatabase: SqliteDatabase; keys: RunKeys }): Promise<RouterCredential> {
  const choice = await new SqliteModelPreferenceStore(input.appDatabase).getRouter(input.userId);
  if (!choice) return { kind: "app" };
  const records = await new SqliteVaultKeyStore(input.appDatabase).list(input.userId);
  const { connected, refused } = providerKeyStates([{ id: ROUTER_MODEL_PROVIDER, models: [] }], records);
  if (refused.length > 0) return { kind: "unusable", reason: "key_refused" };
  // Sempre a chave do provedor do roteador: a de outro provedor nunca vai a ele.
  const apiKey = connected.length > 0 ? await input.keys.get(ROUTER_MODEL_PROVIDER, { modelProvider: "OpenRouter" }) : undefined;
  return apiKey ? { kind: "person", model: choice.model, apiKey } : { kind: "unusable", reason: "key_missing" };
}

/** A porta da lista fechada com a escolha da pessoa, lida a cada chamada. */
export function choiceWithRouter(complete: ChoiceCompletion, credential: () => Promise<RouterCredential>): ChoiceCompletion {
  return async <C extends string>(request: ChoiceRequest<C>): Promise<ChoiceResult<C>> => {
    const router = await credential();
    if (router.kind === "unusable") return { answer: null, reason: router.reason };
    return complete(router.kind === "person" ? { ...request, model: router.model, apiKey: router.apiKey } : request);
  };
}

/** O mesmo para a porta do esquema. */
export function schemaWithRouter(complete: SchemaCompletion, credential: () => Promise<RouterCredential>): SchemaCompletion {
  return async <S extends z.ZodType>(request: SchemaRequest<S>): Promise<SchemaResult<z.output<S>>> => {
    const router = await credential();
    if (router.kind === "unusable") return { answer: null, reason: router.reason };
    return complete(router.kind === "person" ? { ...request, model: router.model, apiKey: router.apiKey } : request);
  };
}
