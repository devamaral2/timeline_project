import type { Metadata } from "next";
import { PanelScreen } from "@/components/panel/PanelScreen";

export const metadata: Metadata = {
  title: "Painel — Agente pessoal",
  description: "O painel do seu dia.",
};

/** O Painel ainda é uma tela provisória, sem dados: só o título e o estado vazio. */
export default function PanelPage() {
  return <PanelScreen />;
}
