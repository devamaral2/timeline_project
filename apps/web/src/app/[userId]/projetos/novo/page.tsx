import type { Metadata } from "next";
import { NewProjectScreen } from "@/components/projects/NewProjectScreen";

export const metadata: Metadata = {
  title: "Novo projeto — Agente pessoal",
};

export default async function NewProjectPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <NewProjectScreen userId={userId} />;
}
