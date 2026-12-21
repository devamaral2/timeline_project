import type { FreeUsageDto } from "@repo/contracts";
import { FREE_MODEL_PROVIDER, type FreeUsageSettings } from "@repo/agents/catalog";
import type { FreeOffer, PublishedProviders } from "./model-catalog";

/** De onde sai o uso gratis de uma pessoa: o que o ambiente configura, o quanto ela gastou e o catalogo publicado. */
export interface FreeOfferSources {
  /** `undefined`: este ambiente nao tem o uso gratis (`freeUsageSettings`). */
  settings: FreeUsageSettings | undefined;
  /** Os pedidos gratis que a pessoa gastou; `undefined` sem o `agents.db`. */
  used: ((userId: string) => Promise<number>) | undefined;
  published(): Promise<PublishedProviders | undefined>;
}

/** Quem pergunta: o papel e o que o auth disse neste pedido, nunca o corpo (spec #436, #488). */
export interface FreeActor {
  userId: string;
  admin?: boolean | undefined;
}

/** `GET /api/ai/free-usage`: o que a pessoa usou e o que resta, ou que o administrador nao tem limite. */
export async function freeUsageOf({ settings, used }: FreeOfferSources, { userId, admin }: FreeActor): Promise<FreeUsageDto> {
  if (!settings || !used) return { status: "off" };
  if (admin === true) return { status: "unlimited", model: settings.model };
  const spent = await used(userId);
  return { status: "limited", model: settings.model, used: spent, limit: settings.limit, remaining: Math.max(0, settings.limit - spent) };
}

/** O uso gratis do seletor do chat: o saldo e, para o administrador, os outros modelos do OpenRouter que ele escolhe (#492). */
export async function freeOfferOf(sources: FreeOfferSources, actor: FreeActor): Promise<FreeOffer> {
  const usage = await freeUsageOf(sources, actor);
  if (usage.status !== "unlimited") return { usage };
  const router = (await sources.published())?.find((provider) => provider.id === FREE_MODEL_PROVIDER);
  return { usage, adminModels: (router?.models ?? []).map((model) => ({ id: model.id, name: model.name })) };
}
