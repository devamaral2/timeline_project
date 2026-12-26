import type { ArtifactDto } from "@repo/contracts";
import { isReadOnly } from "@/lib/session/read-only-store";

/**
 * Os ultimos artefatos abertos nesta aba, com a tela montada (ADR 0074): reabrir um deles desenha na hora, e a leitura do
 * servidor confirma ou troca. So na memoria, de proposito: sono e saude nao ficam gravados no computador, e sair da conta
 * apaga tudo. O visitante com o link nao guarda nada (ele le menos do que o dono, sobre os mesmos ids).
 */
const MAX_COPIES = 50;
const copies = new Map<string, ArtifactDto>();

const keyOf = (userId: string, artifactId: string) => `${userId}/${artifactId}`;

export function artifactCopy(userId: string, artifactId: string): ArtifactDto | null {
  return isReadOnly() ? null : (copies.get(keyOf(userId, artifactId)) ?? null);
}

export function keepArtifactCopy(userId: string, artifact: ArtifactDto): void {
  if (isReadOnly()) return;
  const key = keyOf(userId, artifact.id);
  // Tirar e por de novo leva para o fim: quem sai primeiro e o que nao se abre ha mais tempo.
  copies.delete(key);
  copies.set(key, artifact);
  const oldest = copies.keys().next().value;
  if (copies.size > MAX_COPIES && oldest !== undefined) copies.delete(oldest);
}

/** O artefato mudou ou deixou de existir: a copia nao vale mais, de quem quer que seja. */
export function dropArtifactCopy(artifactId: string): void {
  for (const key of copies.keys()) if (key.endsWith(`/${artifactId}`)) copies.delete(key);
}

export function clearArtifactCopies(): void {
  copies.clear();
}
