/*
 * O que o leitor da ficha sabe dos arquivos pelo caminho deles. Sem React nem API, para o gerador de fixtures do mobile o
 * importar (`domain/agents/AgentFiles.kt`).
 */

/** Só o markdown tem as duas vistas, formatado e texto bruto; um script é sempre texto bruto. */
export function isMarkdownFile(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** O arquivo da lista que um link do texto de `from` cita, com `./`, `../` e a pasta de `from`; `undefined` se não é nenhum. */
export function linkedFile(paths: readonly string[], from: string, href: string): string | undefined {
  const target = decoded(href.split(/[?#]/)[0] ?? "");
  if (target === "" || target.startsWith("/")) return undefined;
  const steps = from.split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") {
      if (steps.pop() === undefined) return undefined;
    } else if (step !== "" && step !== ".") steps.push(step);
  }
  const path = steps.join("/");
  return paths.includes(path) ? path : undefined;
}
