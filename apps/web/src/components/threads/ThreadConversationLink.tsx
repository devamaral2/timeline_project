"use client";

import type { ThreadKind } from "@repo/contracts";
import Link from "next/link";
import type { ReactNode } from "react";
import { requestHubOpen } from "@/components/hub/hub-open";
import { opensReading, threadConversationHref } from "@/lib/threads/thread-conversation";

/**
 * O caminho para a conversa de uma thread, no momento de uma execucao quando se diz qual (spec 364, ticket 369). O endereco e
 * sempre o da conversa da thread (`threadConversationHref`): nas threads que nao sao chat e a leitura. Na de chat, o toque abre
 * o chat do painel direto no turno (com o foco no campo, em `reply`), sem passar pela rota; o endereco segue valendo para
 * abrir em outra aba, onde a rota faz o mesmo e volta ao detalhe.
 */
export function ThreadConversationLink({ userId, threadId, kind, runId, reply = false, className, attributes, children }: {
  userId: string;
  threadId: string;
  kind: ThreadKind;
  runId?: string;
  reply?: boolean;
  className?: string;
  /** Atributos do link (o nome para o leitor de tela e os `data-*` do estilo), para quem o desenha como botao. */
  attributes?: Record<string, string>;
  children: ReactNode;
}) {
  const chat = !opensReading(kind);
  return (
    <Link
      {...attributes}
      href={threadConversationHref(userId, threadId, runId, { reply: chat && reply })}
      className={className}
      onClick={
        chat
          ? (click) => {
              click.preventDefault();
              requestHubOpen({ conversation: { id: threadId, ...(runId ? { runId } : {}), ...(reply ? { focus: true } : {}) } });
            }
          : undefined
      }
    >
      {children}
    </Link>
  );
}
