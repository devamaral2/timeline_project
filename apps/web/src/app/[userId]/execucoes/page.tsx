import type { Metadata } from "next";
import { ThreadsScreen } from "@/components/threads/ThreadsScreen";

export const metadata: Metadata = {
  title: "Execuções — Agente pessoal",
  description: "As threads de agente: o que está aguardando revisão, as rotinas e o que já terminou.",
};

/** As threads carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function ThreadsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ThreadsScreen userId={userId} />;
}
