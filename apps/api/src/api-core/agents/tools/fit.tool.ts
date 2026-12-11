import { z } from "zod";
import { fitToWorkout } from "../../fit/fit-workout";
import type { WorkoutImports } from "../../fit/workout-imports";
import { MailboxUnavailableError, parseAttachmentRef, type MailAttachment, type Mailbox } from "../../email/mailbox";
import type { AgentTool, AgentToolContext } from "../agent-tool";

/**
 * `read_fit_file` (spec #321, ticket #331, ADR 0038): le um anexo `.fit` ja baixado e o devolve no formato do
 * `save_workout`. O binario nunca chega ao modelo: os bytes ficam em `AgentRunState.attachments` e so o treino ja lido
 * volta. Substitui os scripts Python da skill `wearable-workout-data`.
 */

const input = z.object({
  ref: z.string().trim().min(1).describe("A `ref` que `download_attachment` devolveu para o anexo `.fit`."),
});

export function readFitFileTool(deps: { mailbox: Mailbox; imports: WorkoutImports }): AgentTool<z.infer<typeof input>> {
  /** Os bytes da execucao; depois de uma retomada o mapa esta vazio e a referencia basta para baixar de novo. */
  async function attachmentOf(ref: string, context: AgentToolContext): Promise<MailAttachment | { error: string }> {
    const known = context.state.attachments.get(ref);
    if (known) return known;
    const parsed = parseAttachmentRef(ref);
    if (!parsed) return { error: `\`${ref}\` não é uma referência de anexo: use a \`ref\` que download_attachment devolveu.` };
    try {
      const attachment = await deps.mailbox.downloadAttachment({ ...parsed, ...(context.signal ? { signal: context.signal } : {}) });
      context.state.attachments.set(ref, attachment);
      return attachment;
    } catch (error) {
      if (error instanceof MailboxUnavailableError) return { error: error.message };
      return { error: `Não consegui baixar o anexo ${ref}: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  return {
    name: "read_fit_file", writes: false, ownerOnly: true,
    description: [
      "Lê um anexo `.fit` do relógio (Zepp/Amazfit, Garmin...) já baixado com download_attachment e devolve `workout`: o treino da sessão, JÁ nos argumentos do `save_workout` (tipo, início local com fuso, duração, distância, ritmo, FC, zonas, passos, voltas, trajeto, `sourceFile`).",
      "Para gravar, chame save_workout UMA vez com `workout` exatamente como veio: não re-digite, não arredonde, não recalcule nem complete nenhum número. `recordWindow` é só a forma dos registros (FC do começo e do fim: o fim é a recuperação), nunca vai ao save_workout.",
      "Se vier `alreadyImported`, esse arquivo já virou um treino: NÃO chame save_workout. Se vier erro (mais de uma sessão, voltas demais, arquivo corrompido), diga qual arquivo e por quê: não divida, não corte e não digite os números à mão.",
    ].join("\n"),
    input,
    async execute({ ref }, context) {
      const attachment = await attachmentOf(ref, context);
      if ("error" in attachment) return { failed: true, text: attachment.error };
      const parsed = await fitToWorkout(attachment.data, attachment.filename);
      if (!parsed.ok) return { failed: true, text: parsed.reason };
      const imported = await deps.imports.findBySourceFile(context.owner.userId, attachment.filename);
      if (imported) {
        return {
          text: JSON.stringify({
            filename: attachment.filename, alreadyImported: true, artifactId: imported.artifactId,
            note: "Este arquivo já foi importado: não chame save_workout.",
          }),
          ids: [imported.artifactId],
        };
      }
      return { text: JSON.stringify({ filename: attachment.filename, workout: parsed.workout, recordWindow: parsed.recordWindow }) };
    },
  };
}
