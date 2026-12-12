import type { Metadata } from "next";
import { ChatTaskDetailView } from "@/components/task-detail/ChatTaskDetailView";

export const metadata: Metadata = {
  title: "Conversa — Agente pessoal",
  description: "O resumo da conversa com o assistente: a situação, os modelos e o caminho de volta ao chat.",
};

/** A conversa carrega no cliente: `GET /api/requests/:id` precisa da sessão do navegador. */
export default async function ConversationPage({ params }: { params: Promise<{ userId: string; conversationId: string }> }) {
  const { userId, conversationId } = await params;
  return <ChatTaskDetailView userId={userId} conversationId={conversationId} />;
}
