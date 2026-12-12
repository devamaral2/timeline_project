import type { Metadata } from "next";
import { AgentRunDetailScreen } from "@/components/agent-runs/AgentRunDetailScreen";

export const metadata: Metadata = {
  title: "Execução — Agente pessoal",
  description: "O que o agente fez nesta execução, ao vivo.",
};

/** A execução carrega no cliente: o log e o stream precisam da sessão do navegador. */
export default async function AgentRunPage({ params }: { params: Promise<{ userId: string; runId: string }> }) {
  const { userId, runId } = await params;
  return <AgentRunDetailScreen userId={userId} runId={runId} />;
}
