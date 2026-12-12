import type { Metadata } from "next";
import { AgentRunsScreen } from "@/components/agent-runs/AgentRunsScreen";

export const metadata: Metadata = {
  title: "Execuções — Agente pessoal",
  description: "As execuções de agente: inicie, acompanhe ao vivo e cancele.",
};

/** As execuções carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function AgentRunsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <AgentRunsScreen userId={userId} />;
}
