import type { Metadata } from "next";
import { ConnectionDetailScreen } from "@/components/connections/ConnectionDetailScreen";

export const metadata: Metadata = {
  title: "Detalhe da conexão — Agente pessoal",
  description: "Estado da conta, ações no Composio e links oficiais do MCP e do serviço.",
};

/** O detalhe carrega no cliente: a leitura exige a sessão autenticada do navegador. */
export default async function ConnectionDetailPage({
  params,
}: {
  params: Promise<{ userId: string; slug: string }>;
}) {
  const { userId, slug } = await params;
  return <ConnectionDetailScreen userId={userId} slug={decodeURIComponent(slug)} />;
}
