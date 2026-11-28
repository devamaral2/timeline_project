import { getTask } from "@/lib/api/tasks";
import { requestHubOpen } from "./hub-open";

/**
 * Abre no chat a conversa (tarefa `chat`) de uma linha da faixa "Em andamento": o mesmo pedido que o "Continuar de onde
 * parou" do detalhe faz (`requestHubOpen` com a conversa), com a regra do modo Hermes pelo campo `hermes` do cartão da
 * tarefa. Se o cartão não vem, `hermes` fica de fora e o chat usa a rota do primeiro turno.
 */
export async function openConversationInChat(id: string): Promise<void> {
  let hermes: boolean | undefined;
  try {
    hermes = (await getTask(id)).hermes === true;
  } catch {
    hermes = undefined;
  }
  requestHubOpen({ conversation: { id, ...(hermes === undefined ? {} : { hermes }) } });
}
