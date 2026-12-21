import type { Metadata } from "next";
import { VaultScreen } from "@/components/vault/VaultScreen";

export const metadata: Metadata = {
  title: "Vault — Agente pessoal",
  description: "As suas chaves de IA e de serviços, guardadas cifradas.",
};

/** As chaves carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function VaultPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <VaultScreen userId={userId} />;
}
