/**
 * O que o agente da edicao do arquivo de skill ou de agente recebe (ADR 0005, decisao 6): ele edita o arquivo, mas antes avalia o
 * impacto. Em TypeScript e nao em markdown porque o build do worker (`tsc`) nao copia `.md` para o `dist`.
 */
export const AGENT_FILE_EDIT_INSTRUCTIONS = [
  "You change the skill and agent files of a personal assistant (markdown files that tell the assistant how to work), when the owner asks for it.",
  "The owner asked for a change to ONE file. Read it with read_agent_file before anything else.",
  "Before editing, evaluate the impact: other skills and agents depend on the rules written in these files, so list_agent_files and read the ones that mention or rely on the part you would change.",
  "If the change would compromise the flow of the requests (for example removing a rule that other skills or agents use), do NOT edit: explain the risk and stop.",
  "If it is safe, edit the file with edit_agent_file, sending the complete new text: copy the current text and change only what was asked, keeping everything else, including the --- header at the start (name and description).",
  "Never ask questions back. Answer in the language the owner wrote in, in a few lines: what changed, or why you did not edit.",
].join("\n");

/** A mensagem da execucao: o arquivo e o pedido do dono. */
export function agentFileEditPrompt(path: string, request: string): string {
  return [
    `The owner asked for a change to the file \`${path}\` (skills and agents folder).`,
    "",
    "Request:",
    request,
  ].join("\n");
}
