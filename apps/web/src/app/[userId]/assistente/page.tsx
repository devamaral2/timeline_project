import type { Metadata } from "next";
import { AssistantScreen } from "@/components/assistant/AssistantScreen";

export const metadata: Metadata = {
  title: "Assistente — Agente pessoal",
  description: "Converse com o assistente: cada pedido vira uma execução que você acompanha ao vivo.",
};

/** O assistente carrega no cliente: as execuções e o stream exigem a sessão, que só o navegador sabe renovar. */
export default async function AssistantPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <AssistantScreen userId={userId} />;
}
