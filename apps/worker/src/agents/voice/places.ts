import { MAX_TASK_LOCATION_LENGTH, type PlaceResolver } from "@repo/domain";

/** Um local achado no mapa. */
export interface FoundPlace {
  name: string;
  address: string;
  /** Nome e endereco, o texto que vira o local da tarefa. */
  label: string;
}

/** Busca de locais por texto; o worker a injeta, e os testes a trocam por uma lista. */
export type PlaceSearch = (query: string, limit: number) => Promise<FoundPlace[]>;

const MIN_SAID_LENGTH = 3;
const SEARCH_LIMIT = 8;

/** Palavras que nao distinguem um lugar de outro. */
const FILLER = new Set(["a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em", "na", "no", "nas", "nos", "ao", "aos", "para", "pra"]);

function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !FILLER.has(word));
}

/**
 * O local achado e o que a pessoa disse? Toda palavra dita tem de aparecer nele (sem acento nem caixa). A busca do mapa
 * devolve tambem o que so parece ("Clinica Saude VR" para "clinica saude emocional"); esses ficam de fora.
 */
export function namesPlace(said: string, place: FoundPlace): boolean {
  const wanted = words(said);
  const have = new Set(words(place.label));
  return wanted.length > 0 && wanted.every((word) => have.has(word));
}

/** Entre os locais achados (na ordem do mapa, que ja pesa a relevancia), o primeiro que e o que a pessoa disse. */
export function pickPlace(said: string, found: readonly FoundPlace[]): FoundPlace | undefined {
  return found.find((place) => namesPlace(said, place));
}

/**
 * O local que a IA tirou da fala ("clinica saude emocional") vira o endereco de um lugar que existe no mapa, o que melhor
 * combina com o texto. Sem um lugar que bata com o que foi dito (ou com o mapa fora do ar), fica o texto como a pessoa
 * disse: um endereco errado e pior que nenhum. E a mesma regra do `PlaceResolver` da API, que o worker nao pode importar.
 */
export function createPlaceResolver(options: { search: PlaceSearch }): PlaceResolver {
  return {
    async resolve(said) {
      const text = said.trim().slice(0, MAX_TASK_LOCATION_LENGTH);
      if (text.length < MIN_SAID_LENGTH) return text;
      const found = await options.search(text, SEARCH_LIMIT).catch(() => []);
      return (pickPlace(text, found)?.label ?? text).slice(0, MAX_TASK_LOCATION_LENGTH);
    },
  };
}

interface PhotonFeature {
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

const DEFAULT_PHOTON_URL = "https://photon.komoot.io/api/";
const TIMEOUT_MS = 4_000;

const join = (parts: readonly (string | undefined)[]) => parts.filter((part): part is string => Boolean(part?.trim())).join(", ");

export function toFoundPlace(feature: PhotonFeature): FoundPlace | undefined {
  const p = feature.properties;
  if (!p) return undefined;
  const street = p.street ? [p.street, p.housenumber].filter(Boolean).join(" ") : "";
  const name = p.name?.trim() || street;
  if (!name) return undefined;
  const address = join([p.name?.trim() ? street : undefined, p.district, p.city ?? p.locality ?? p.county, p.state, p.country]);
  return { name, address, label: join([name, address]) };
}

/**
 * Photon (komoot) sobre dados do OpenStreetMap: busca por prefixo, sem chave. `PLACES_SEARCH_URL` troca o servidor. Mapa fora
 * do ar nao quebra a execucao: a busca devolve nada e o local fica como foi dito.
 */
export function photonPlaceSearch(
  baseUrl: string = process.env.PLACES_SEARCH_URL || DEFAULT_PHOTON_URL,
  fetchImpl: typeof fetch = fetch,
): PlaceSearch {
  return async (query, limit) => {
    const url = new URL(baseUrl);
    url.searchParams.set("q", query);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("lang", "default");
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "User-Agent": "timeline-worker" } });
      if (!response.ok) return [];
      const body = (await response.json()) as { features?: PhotonFeature[] };
      const seen = new Set<string>();
      return (body.features ?? []).flatMap((feature) => {
        const place = toFoundPlace(feature);
        if (!place || seen.has(place.label)) return [];
        seen.add(place.label);
        return [place];
      });
    } catch {
      return [];
    }
  };
}
