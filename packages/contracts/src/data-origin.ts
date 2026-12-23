/**
 * De onde veio o que está guardado (spec #534, ADR 0082), da classe mais confiável para a menos: a pessoa escreveu; o modelo
 * escreveu sem ler nada de fora; o modelo escreveu depois de ler algo de fora (ferramenta: web, e-mail, MCP de terceiro) ou um
 * registro que já era assim. Um arquivo sem dependências, que o `app.db`, a API, o MCP e o worker leem igual.
 */
export const DATA_ORIGINS = ["person", "model", "tool"] as const;
export type DataOrigin = (typeof DATA_ORIGINS)[number];

/** A menos confiável das classes dadas; sem nenhuma, a da pessoa. */
export function leastTrustedOrigin(...origins: readonly (DataOrigin | undefined)[]): DataOrigin {
  return origins.reduce<DataOrigin>((worst, origin) => (origin && DATA_ORIGINS.indexOf(origin) > DATA_ORIGINS.indexOf(worst) ? origin : worst), "person");
}

/** O valor (uma resposta da API, em qualquer profundidade) traz um registro de origem `tool`? */
export function carriesToolContent(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(carriesToolContent);
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([key, entry]) => (key === "origin" && entry === "tool") || carriesToolContent(entry));
}
