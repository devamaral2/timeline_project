import type { Metadata } from "next";
import { ProjectsScreen } from "@/components/projects/ProjectsScreen";

export const metadata: Metadata = {
  title: "Projetos — Agente pessoal",
  description: "Seus projetos, com a descrição e onde está o código de cada um.",
};

/** A lista carrega no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function ProjectsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ProjectsScreen userId={userId} />;
}
