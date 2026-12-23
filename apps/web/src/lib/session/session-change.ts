/**
 * O que toda mudanca em `/api/session/*` leva quando nao tem o que dizer: um corpo JSON vazio, que a rota exige
 * (ADR 0083). Um formulario de outro site nao consegue manda-lo.
 */
export const EMPTY_JSON = { headers: { "content-type": "application/json" }, body: "{}" } as const;
