import type { Metadata } from "next";
import { ScheduledTaskEditScreen } from "@/components/agent-runs/scheduled/ScheduledTaskScreens";

export const metadata: Metadata = { title: "Editar tarefa agendada — Agente pessoal" };

export default async function EditScheduledTaskPage({ params }: { params: Promise<{ userId: string; agendadaId: string }> }) {
  const { userId, agendadaId } = await params;
  return <ScheduledTaskEditScreen userId={userId} scheduleId={agendadaId} />;
}
