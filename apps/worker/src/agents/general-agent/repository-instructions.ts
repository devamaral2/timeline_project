import type { AgentCapability } from "@repo/agents";
import type { ContentOrigin } from "@repo/contracts";
import { addressOf } from "../injection-guard/guard";
import { REPOSITORY_INSTRUCTIONS_CAPABILITY, type RepositoryInstructions, type RepositoryReader } from "./capabilities/workspace";

/**
 * O `AGENTS.md` (ou `CLAUDE.md`) dos repositorios do workspace no prompt do `coder`: os que ja estavam la entram na montagem, e o de
 * um repositorio clonado no meio da execucao entra antes da chamada seguinte ao modelo.
 */

/** O nome do `AGENTS.md` no registro da conferencia, quando o box nao diz os arquivos. */
const REPOSITORY_ADDRESS = "AGENTS.md";

export interface RepositoryPrompt {
  /** O que fecha o prompt na montagem; nada quando o workspace nao tem instrucoes. */
  readonly capability?: AgentCapability;
  /** O `systemUpdate` do laco (`AssembleAgentOptions`): o que os comandos trouxeram e o modelo ainda nao tem. */
  update(systemPrompt: string, signal?: AbortSignal): Promise<string | undefined>;
}

export interface RepositoryPromptOptions {
  box: RepositoryReader;
  /** A conferencia de conteudo (`TurnContext.screenContent`). No sim, ela para a execucao. */
  screen: (text: string, origin: ContentOrigin) => Promise<string | undefined>;
}

/**
 * O texto que o modelo le. O `AGENTS.md` do repositorio e conteudo de fora: passa pela mesma conferencia antes de entrar no prompt
 * de sistema. O paragrafo que o box escreve antes dos arquivos fica de fora dela (e texto do produto que fala com o agente). Sem
 * resposta, o agente segue sem os arquivos e le o aviso.
 */
async function screened({ text, files }: RepositoryInstructions, screen: RepositoryPromptOptions["screen"]): Promise<string> {
  const start = text.indexOf("\n\n## ");
  const withheld = await screen(start < 0 ? text : text.slice(start + 2), {
    source: "terminal",
    tool: REPOSITORY_INSTRUCTIONS_CAPABILITY,
    address: addressOf({ path: files.join(", ") }) ?? REPOSITORY_ADDRESS,
  });
  if (!withheld) return text;
  return `As instruções do repositório (AGENTS.md / CLAUDE.md) não foram incluídas: não puderam ser conferidas contra prompt injection. ${withheld}`;
}

/**
 * Os arquivos da montagem que o modelo tem. Na retomada ele segue com o prompt gravado, e nao com o desta montagem: conta o arquivo
 * cujo texto esta la por inteiro. So o nome nao prova nada, porque o `AGENTS.md` de um repositorio pode trazer o titulo do de outro.
 */
function delivered(initial: RepositoryInstructions, instruction: string, systemPrompt: string): string[] {
  if (systemPrompt.includes(instruction)) return [...initial.files, ...initial.listed];
  return initial.files.filter((_file, index) => {
    const section = initial.sections[index];
    return section !== undefined && systemPrompt.includes(section);
  });
}

export async function createRepositoryPrompt({ box, screen }: RepositoryPromptOptions): Promise<RepositoryPrompt> {
  const initial = box.repository;
  const instruction = initial ? await screened(initial, screen) : undefined;
  /** Os que esta montagem ja levou ao modelo, ou tentou: o que ficou retido nao repete o aviso a cada comando. */
  const handled = new Set<string>();
  /** Ate que comando o workspace ja foi olhado. Na primeira vez olha sempre: uma retomada pode ter um clone de antes da queda. */
  let seen = -1;

  return {
    ...(instruction !== undefined ? { capability: { name: REPOSITORY_INSTRUCTIONS_CAPABILITY, instruction } } : {}),
    async update(systemPrompt, signal) {
      const commands = box.commandsRun();
      if (commands === seen) return undefined;
      if (seen < 0 && initial && instruction !== undefined) for (const file of delivered(initial, instruction, systemPrompt)) handled.add(file);
      const found = await box.readRepository([...handled], signal);
      // O box fora do ar: olha de novo na proxima rodada.
      if (found === "unavailable") return undefined;
      seen = commands;
      if (found === "none") return undefined;
      const fresh = [...found.files, ...found.listed].filter((file) => !handled.has(file));
      if (fresh.length === 0) return undefined;
      for (const file of fresh) handled.add(file);
      return screened(found, screen);
    },
  };
}
