import type { Metadata } from "next";
import { ComputerScreen } from "@/components/computer/ComputerScreen";

export const metadata: Metadata = {
  title: "Computador — Agente pessoal",
  description: "A tela do seu computador, ao vivo, com a opção de assumir o controle.",
};

/** A tela é a de quem está na sessão: o `userId` do endereço só monta o caminho de volta. */
export default async function ComputerPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ComputerScreen userId={userId} />;
}
