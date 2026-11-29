import type { Metadata } from "next";
import { ProjectDetailScreen } from "@/components/project-detail/ProjectDetailScreen";

export const metadata: Metadata = {
  title: "Projeto — Agente pessoal",
};

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ userId: string; projectId: string }>;
  searchParams: Promise<{ de?: string | string[] }>;
}) {
  const [{ userId, projectId }, { de }] = await Promise.all([params, searchParams]);
  return <ProjectDetailScreen key={projectId} userId={userId} projectId={projectId} from={typeof de === "string" ? de : undefined} />;
}
