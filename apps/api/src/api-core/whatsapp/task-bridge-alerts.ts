import type { CreateTaskInput } from "@repo/contracts";
import type { AuthenticatedUser } from "../../http/request-identity/authenticated-user";
import type { BridgeAlerts } from "./whatsapp-bridge";

const MESSAGES = {
  connection_lost: {
    name: "WhatsApp sem conexão",
    description:
      "A ponte do WhatsApp está sem conexão há mais de 10 minutos e segue tentando sozinha. Se o aviso persistir, abra a tela da ponte para ver o estado e, se pedir, parear de novo com o QR code.",
  },
  logged_out: {
    name: "WhatsApp desconectado: pareie de novo",
    description:
      "O WhatsApp desligou o aparelho da ponte (a sessão foi encerrada pelo celular ou expirou). Abra a tela da ponte, leia o QR code em Aparelhos conectados e o resumo do dia volta a funcionar.",
  },
} as const;

/**
 * O aviso da queda e uma tarefa do dono, marcada para daqui a um minuto com lembrete na hora: o lembrete que ja chega
 * ao celular (Android) e ao web e o aviso, sem canal novo. Quem recebe e o dono das integracoes (`AGENT_OWNER_USER_ID`).
 */
export class TaskBridgeAlerts implements BridgeAlerts {
  constructor(
    private readonly createTask: { execute(input: CreateTaskInput, actor: AuthenticatedUser): Promise<{ taskId: string }> },
    private readonly ownerUserId: () => string | undefined,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async raise(reason: "logged_out" | "connection_lost"): Promise<void> {
    const owner = this.ownerUserId();
    if (!owner) throw new Error("AGENT_OWNER_USER_ID is not set: nobody to warn about the WhatsApp bridge");
    const message = MESSAGES[reason];
    await this.createTask.execute(
      {
        name: message.name,
        description: message.description,
        startedAt: new Date(this.clock().getTime() + 60_000).toISOString(),
        notifyOffsetsMinutes: [1],
      },
      { userId: owner },
    );
  }
}
