import type { Metadata } from "next";
import { ProvidersScreen } from "@/components/providers/providers-screen";

export const metadata: Metadata = { title: "Provedores — Agente pessoal" };

export default async function ProvidersPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ProvidersScreen userId={userId} />;
}
