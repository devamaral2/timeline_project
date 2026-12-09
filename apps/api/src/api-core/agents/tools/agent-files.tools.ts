import { z } from "zod";
import { AgentFileNotFoundError, type AgentFilesService } from "../../agent/config/agent-files.service";
import type { AgentTool } from "../agent-tool";

/**
 * Os arquivos que o agente geral le e grava (pedido de alteracao de skill, ADR 0005): so os de perfil e de skill, sob
 * `hermes/agents/*.md` e `hermes/skills/<skill>/SKILL.md`, como a pasta que o `AgentFilesService` acompanha. Qualquer outro
 * caminho, ou um que saia dessas pastas, e recusado aqui antes de chegar ao servico (que ainda confere que o arquivo e
 * conhecido).
 */
const SEGMENT = "[A-Za-z0-9][\\w.-]*";
const ALLOWED = new RegExp(`^hermes/(agents/${SEGMENT}\\.md|skills/${SEGMENT}(/${SEGMENT})*/SKILL\\.md)$`);

function allowed(path: string): boolean {
  return ALLOWED.test(path) && !path.split("/").some((part) => part === "..");
}

const REFUSED = "Caminho recusado: só leio e gravo arquivos de perfil (hermes/agents/*.md) e de skill (hermes/skills/<skill>/SKILL.md).";
/** O cabecalho `---` de um perfil ou de uma skill e o que o carrega: um texto novo sem ele quebraria o arquivo. */
const HEADER = /^---\r?\n[\s\S]*?\r?\n---/;

const readInput = z.object({ path: z.string().min(1).describe("O caminho do arquivo, como foi dito no pedido (hermes/agents/x.md ou hermes/skills/x/SKILL.md).") });
const writeInput = z.object({
  path: z.string().min(1).describe("O mesmo caminho que você leu."),
  text: z.string().min(1).describe("O texto COMPLETO novo do arquivo, com o cabeçalho `---` preservado."),
});

/**
 * `read_agent_file` e `write_agent_file`: o agente geral edita as instrucoes e as skills dos perfis a pedido do dono. Nao
 * criam arquivos (o servico so troca o texto de um arquivo que a pasta ja tem; o anterior vai para backup) e so o dono
 * (`ownerOnly`) as tem.
 */
export function agentFileTools(files: Pick<AgentFilesService, "read" | "write">): AgentTool[] {
  const read: AgentTool<z.infer<typeof readInput>> = {
    name: "read_agent_file",
    writes: false,
    ownerOnly: true,
    description: "Lê o texto de um arquivo de perfil ou de skill (hermes/agents/*.md ou hermes/skills/<skill>/SKILL.md). Nenhum outro caminho.",
    input: readInput,
    async execute({ path }) {
      if (!allowed(path)) return { failed: true, text: REFUSED };
      try {
        return { text: files.read(path).text };
      } catch (error) {
        if (error instanceof AgentFileNotFoundError) return { failed: true, text: `Arquivo não encontrado: ${path}` };
        throw error;
      }
    },
  };

  const write: AgentTool<z.infer<typeof writeInput>> = {
    name: "write_agent_file",
    writes: true,
    ownerOnly: true,
    description: [
      "Grava o texto novo de um arquivo de perfil ou de skill que já existe (hermes/agents/*.md ou hermes/skills/<skill>/SKILL.md).",
      "Leia antes, edite só o que o pedido trata e mande o texto inteiro, com o cabeçalho `---`. O texto anterior fica em backup.",
    ].join("\n"),
    input: writeInput,
    async execute({ path, text }) {
      if (!allowed(path)) return { failed: true, text: REFUSED };
      let before: string;
      try {
        before = files.read(path).text;
      } catch (error) {
        if (error instanceof AgentFileNotFoundError) return { failed: true, text: `Arquivo não encontrado: ${path}` };
        throw error;
      }
      if (HEADER.test(before) && !HEADER.test(text)) {
        return { failed: true, text: "Nada foi gravado: o texto novo perdeu o cabeçalho `---` do arquivo. Mande o texto completo, com o cabeçalho." };
      }
      if (text === before) return { text: "O texto é igual ao que já estava: nada mudou." };
      await files.write(path, text);
      return { text: `Gravei ${path}; o texto anterior ficou em backup.` };
    },
  };

  return [read, write];
}
