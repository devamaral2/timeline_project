import type { Metadata } from "next";
import { ThreadConversationScreen } from "@/components/threads/ThreadConversationScreen";

export const metadata: Metadata = {
  title: "Conversa da thread — Agente pessoal",
  description: "A conversa de cada execução de uma thread, só para leitura.",
};

/** A conversa carrega no cliente: a leitura exige a sessão do navegador. A ancora `#exec-<runId>` leva a uma execucao. */
export default async function ThreadConversationPage({ params }: { params: Promise<{ userId: string; threadId: string }> }) {
  const { userId, threadId } = await params;
  return <ThreadConversationScreen userId={userId} threadId={threadId} />;
}
