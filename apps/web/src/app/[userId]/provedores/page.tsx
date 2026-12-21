import type { Metadata } from "next";
import { ProvidersScreen } from "@/components/providers/ProvidersScreen";

export const metadata: Metadata = {
  title: "Provedores — Agente pessoal",
  description: "Os provedores de modelos de IA, as suas chaves e o modelo padrão.",
};

/** Os provedores carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function ProvidersPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ProvidersScreen userId={userId} />;
}
