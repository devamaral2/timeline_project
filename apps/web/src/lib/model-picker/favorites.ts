/**
 * Os modelos favoritos do seletor, que ficam no aparelho: o id do modelo nas opções por empresa (`CompanyModelDto.id`) ou
 * o do modelo do computador (`computerFavoriteId`), na ordem em que foram guardados.
 */
export const FAVORITES_KEY = "braid.model-favorites";

export function toggleFavoriteId(favorites: readonly string[], modelId: string): string[] {
  return favorites.includes(modelId) ? favorites.filter((id) => id !== modelId) : [...favorites, modelId];
}

/** Qualquer falha (sem armazenamento, texto quebrado, forma errada) vira lista vazia. */
export function readFavoriteIds(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((entry): entry is string => typeof entry === "string" && entry !== ""))];
  } catch {
    return [];
  }
}

export function writeFavoriteIds(favorites: readonly string[]): void {
  try {
    window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  } catch {
    // Sem armazenamento os favoritos valem só até fechar a página.
  }
}
