import type { Metadata } from "next";
import { FoldersScreen } from "@/components/folders/FoldersScreen";

export const metadata: Metadata = {
  title: "Abrir pasta — Agente pessoal",
  description: "Abra uma pasta do seu computador como projeto.",
};

/** As pastas carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function FoldersPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <FoldersScreen userId={userId} />;
}
