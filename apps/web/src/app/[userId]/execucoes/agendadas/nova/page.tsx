import type { Metadata } from "next";
import { ScheduledTaskCreateScreen } from "@/components/agent-runs/scheduled/ScheduledTaskScreens";

export const metadata: Metadata = { title: "Nova tarefa agendada — Agente pessoal" };

export default async function NewScheduledTaskPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ScheduledTaskCreateScreen userId={userId} />;
}
