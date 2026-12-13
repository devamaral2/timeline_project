import type { Metadata } from "next";
import { ScheduledTasksScreen } from "@/components/agent-runs/scheduled/ScheduledTasksScreen";

export const metadata: Metadata = {
  title: "Agendadas — Agente pessoal",
  description: "As tarefas agendadas: o que o agente executa em cada horário.",
};

/** As tarefas agendadas carregam no cliente: a leitura exige a sessão, que só o navegador sabe renovar. */
export default async function ScheduledTasksPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  return <ScheduledTasksScreen userId={userId} />;
}
