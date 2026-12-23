import type { Metadata } from "next";
import { AgentsScreen } from "@/components/agents/agents-screen";

export const metadata: Metadata = {
  title: "Agentes — Agente pessoal",
  description: "Os seus agentes, quando usar cada um e o modelo de cada um.",
};

/** Os agentes carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function AgentsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <AgentsScreen userId={userId} />;
}
