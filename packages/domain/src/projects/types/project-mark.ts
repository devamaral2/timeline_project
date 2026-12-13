/**
 * A marca de um projeto (ADR 0034): o glifo, pelo id no catalogo, e o matiz OKLCH (0 a 359), `null` na marca neutra.
 */
export interface ProjectMark {
  glyph: string;
  hue: number | null;
}

/** A onda, o glifo automatico do `diario`. Fica fora do sorteio dos demais. */
const PERSONAL_PROJECT_GLYPH = "wave";

/**
 * A marca que o projeto tem sem escolha da pessoa: o `diario` e a onda neutra; os demais tiram do nome o glifo, entre
 * os do sorteio (`pool`, na ordem do catalogo), e o matiz. Os dois hashes andam pelas unidades UTF-16 do nome e tem
 * multiplicadores diferentes, para glifo e cor nao variarem juntos; o do matiz e o das cores das tags. A migration
 * `0016` repete esta regra em SQL para os projetos que ja existiam.
 */
export function automaticProjectMark(project: { name: string; personal: boolean }, pool: readonly string[]): ProjectMark {
  if (project.personal) return { glyph: PERSONAL_PROJECT_GLYPH, hue: null };
  const glyph = pool[hashName(project.name, 5381, 33) % pool.length];
  if (!glyph) throw new Error("O catalogo nao tem glifo no sorteio automatico");
  return { glyph, hue: hashName(project.name, 0, 31) % 360 };
}

/** Hash sem sinal de 32 bits sobre as unidades UTF-16 do nome. */
function hashName(name: string, seed: number, multiplier: number): number {
  let hash = seed;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * multiplier + name.charCodeAt(index)) >>> 0;
  }
  return hash;
}
