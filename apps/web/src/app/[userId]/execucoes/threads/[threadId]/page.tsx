import type { Metadata } from "next";
import { ThreadDetailScreen } from "@/components/threads/ThreadDetailScreen";

export const metadata: Metadata = {
  title: "Thread — Agente pessoal",
  description: "As execuções de uma thread de agente e a decisão sobre ela.",
};

/** A thread carrega no cliente: a leitura exige a sessão do navegador. */
export default async function ThreadPage({ params }: { params: Promise<{ userId: string; threadId: string }> }) {
  const { userId, threadId } = await params;
  return <ThreadDetailScreen userId={userId} threadId={threadId} />;
}
