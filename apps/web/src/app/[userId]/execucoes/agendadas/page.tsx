import { redirect } from "next/navigation";

/** A lista das agendadas saiu (ADR 0045): a tarefa agendada e uma thread, em Rotinas ou Reservadas. O endereço antigo leva à lista de threads. */
export default async function ScheduledTasksPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  redirect(`/${userId}/execucoes`);
}
