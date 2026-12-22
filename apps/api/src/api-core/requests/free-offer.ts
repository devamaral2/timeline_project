import type { FreeUsageDto } from "@repo/contracts";
import {
  createUsageReservation, FREE_MODEL_PROVIDER, type FreeUsageSettings, type ModelStateSources, type ReserveUsage, type UsageReservationOptions,
} from "@repo/agents/catalog";
import type { FreeOffer, PublishedProviders } from "./model-catalog";

/**
 * A oferta do uso gratis, lida a cada pedido da linha que o worker grava no `agents.db` (ADR 0071). `undefined`: ainda nao ha
 * gravacao, ou o worker a desligou. A API nao tem variavel nenhuma para isto.
 */
export type FreeOfferReader = () => Promise<FreeUsageSettings | undefined>;

/** De onde sai o uso gratis de uma pessoa: a oferta que o worker gravou, o quanto ela gastou e o catalogo publicado. */
export interface FreeOfferSources {
  settings: FreeOfferReader;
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
  const offer = await settings();
  if (!offer || !used) return { status: "off" };
  if (admin === true) return { status: "unlimited", model: offer.model };
  const spent = await used(userId);
  return { status: "limited", model: offer.model, used: spent, limit: offer.limit, remaining: Math.max(0, offer.limit - spent) };
}

/** O uso gratis do seletor do chat: o saldo e, para o administrador, os outros modelos do OpenRouter que ele escolhe (#492). */
export async function freeOfferOf(sources: FreeOfferSources, actor: FreeActor): Promise<FreeOffer> {
  const usage = await freeUsageOf(sources, actor);
  if (usage.status !== "unlimited") return { usage };
  const router = (await sources.published())?.find((provider) => provider.id === FREE_MODEL_PROVIDER);
  return { usage, adminModels: (router?.models ?? []).map((model) => ({ id: model.id, name: model.name })) };
}

/**
 * O registro de uso de cada pedido (`createUsageReservation`) com a oferta lida na hora: um worker reiniciado com outro limite vale
 * no pedido seguinte, sem reiniciar a API.
 */
export function reserveUsageFromOffer(sources: ModelStateSources, offer: FreeOfferReader, options: UsageReservationOptions = {}): ReserveUsage {
  return async (request) => createUsageReservation(sources, await offer(), options)(request);
}
