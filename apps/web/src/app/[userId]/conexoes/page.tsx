import type { Metadata } from "next";
import { ConnectionsScreen } from "@/components/connections/ConnectionsScreen";

export const metadata: Metadata = {
  title: "Conexões — Agente pessoal",
  description: "As contas de serviços externos ligadas no Composio e os provedores de modelos que a pessoa adiciona.",
};

/** As conexões carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function ConnectionsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ConnectionsScreen userId={userId} />;
}
