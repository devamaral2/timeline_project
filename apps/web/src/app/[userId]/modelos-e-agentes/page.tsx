import type { Metadata } from "next";
import { ModelsScreen } from "@/components/models-and-agents/models-screen";

export const metadata: Metadata = { title: "Modelos e agentes — Agente pessoal" };

export default async function ModelsAndAgentsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ModelsScreen userId={userId} />;
}
