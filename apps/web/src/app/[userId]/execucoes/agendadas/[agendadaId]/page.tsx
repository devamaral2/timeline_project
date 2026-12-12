import type { Metadata } from "next";
import { ScheduledTaskDetailScreen } from "@/components/agent-runs/scheduled/ScheduledTaskScreens";

export const metadata: Metadata = { title: "Tarefa agendada — Agente pessoal" };

/** A tarefa agendada carrega no cliente, como o resto da área. */
export default async function ScheduledTaskPage({ params }: { params: Promise<{ userId: string; agendadaId: string }> }) {
  const { userId, agendadaId } = await params;
  return <ScheduledTaskDetailScreen userId={userId} scheduleId={agendadaId} />;
}
