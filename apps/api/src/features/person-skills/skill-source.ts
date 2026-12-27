import { SkillError } from "@repo/domain";

/** Onde a pessoa disse que as skills estao, no GitHub. */
export interface SkillSource {
  /** `dono/repositorio`. */
  repository: string;
  /** O ramo, a tag ou o commit; sem ele, o ramo principal. */
  ref?: string;
  /** A pasta de onde ler; vazia para o repositorio inteiro. */
  path: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/;
const invalid = () => new SkillError("skill_source_invalid");

/** Um caminho dentro do repositorio, sem barra nas pontas e sem parte que ande para fora. */
export function repositoryPath(path: string): string {
  const parts = path.split("/").filter((part) => part !== "");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: o que se recusa sao justamente os caracteres de controle
  if (parts.some((part) => part === "." || part === ".." || /[\\\u0000-\u001f]/.test(part))) throw invalid();
  return parts.join("/");
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw invalid();
  }
}

/**
 * Le o que a pessoa escreveu: `dono/repositorio`, o endereco do repositorio, o de uma pasta ou de um `SKILL.md` nele, ou o
 * comando `npx skills add dono/repositorio`. Nunca vira um endereco livre: daqui so saem as partes, e quem busca monta o do GitHub.
 */
export function parseSkillSource(text: string): SkillSource {
  const command = /^npx\s+(?:-y\s+|--yes\s+)?skills(?:@\S+)?\s+add\s+(\S+)/.exec(text.trim());
  const address = (command?.[1] ?? text.trim()).replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").replace(/[?#].*$/, "");
  if (/\s|:/.test(address)) throw invalid();
  const [owner = "", name = "", kind, ref, ...rest] = address.split("/").filter((part) => part !== "").map(decoded);
  const repository = name.replace(/\.git$/i, "");
  if (!OWNER.test(owner) || !REPOSITORY.test(repository) || /^\.+$/.test(repository)) throw invalid();
  const where = { repository: `${owner}/${repository}` };
  if (kind === undefined) return { ...where, path: "" };
  if ((kind !== "tree" && kind !== "blob") || !ref) throw invalid();
  const path = repositoryPath(rest.join("/"));
  if (kind === "tree") return { ...where, ref, path };
  // O endereco de um arquivo so serve quando e o da skill: vale a pasta dele.
  if (!/(?:^|\/)SKILL\.md$/.test(path)) throw invalid();
  return { ...where, ref, path: path.replace(/\/?SKILL\.md$/, "") };
}
