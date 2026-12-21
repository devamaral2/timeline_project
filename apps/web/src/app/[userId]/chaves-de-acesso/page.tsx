import type { Metadata } from "next";
import { AccessKeysScreen } from "@/components/access-keys/AccessKeysScreen";

export const metadata: Metadata = {
  title: "Chaves de acesso — Agente pessoal",
  description: "As chaves que ligam o seu agente ao app pelo MCP.",
};

/** As chaves carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function AccessKeysPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <AccessKeysScreen userId={userId} />;
}
