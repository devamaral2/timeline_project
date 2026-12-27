import type { Metadata } from "next";
import { RepositoriesScreen } from "@/components/repositories/RepositoriesScreen";

export const metadata: Metadata = {
  title: "Repositórios — Agente pessoal",
  description: "Os repositórios do GitHub em que o agente trabalha sozinho.",
};

/** A lista carrega no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function RepositoriesPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <RepositoriesScreen userId={userId} />;
}
