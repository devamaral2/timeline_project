export type PartName = "padroes" | "rotulo" | "roteador" | "conferencia" | "banco";
export const PARTS: readonly PartName[];
export const MISSING_KEY: string;
export function planOf(argv: string[], env: Record<string, string | undefined>): { error: string; parts?: undefined; detector?: undefined } | { error?: undefined; parts: PartName[]; detector?: string };
