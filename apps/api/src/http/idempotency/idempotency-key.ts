import { createHash } from "node:crypto";

/** O formato aceito no header `Idempotency-Key`. */
export const IDEMPOTENCY_KEY_FORMAT = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * O corpo canonico da requisicao: a mesma chave com outro corpo e 422. Os parametros do caminho entram quando existem:
 * sem eles, a mesma chave em duas tarefas devolveria a resposta da primeira para a segunda.
 */
export function idempotencyRequestHash(body: unknown, params?: unknown): string {
  const scoped = params && Object.keys(params).length > 0 ? { params, body: body ?? null } : (body ?? null);
  return createHash("sha256").update(JSON.stringify(scoped)).digest("hex");
}
