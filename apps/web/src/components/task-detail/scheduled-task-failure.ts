import { MAX_ACTIVE_SCHEDULED_TASKS, SCHEDULED_LIMIT_CODE } from "@repo/contracts";
import { ApiRequestError } from "@/lib/api/client-request";

/** A frase de cada recusa da API ao gravar ou ativar a tarefa agendada. */

const LIMIT_MESSAGE = `Você já tem ${MAX_ACTIVE_SCHEDULED_TASKS} tarefas agendadas ativas, o máximo permitido.`;
const PENDING_MESSAGE = "O envio anterior ainda está sendo processado. Tente salvar de novo em instantes.";
const REFUSED_MESSAGE = "A API recusou alguma entrada. Confira os campos e tente de novo.";
const SENT_MESSAGE = "O envio anterior pode ter criado a tarefa. Confira a lista de tarefas antes de tentar de novo.";
const GONE_MESSAGE = "Esta tarefa já não existe. Ela foi apagada em outro lugar.";
const EXPIRED_MESSAGE = "O horário desta tarefa já passou. Edite o agendamento e ative de novo.";

const MESSAGES = {
  create: {
    forbidden: "Você não tem permissão para criar tarefas agendadas.",
    failed: "Não foi possível criar a tarefa agendada. Tente novamente.",
  },
  edit: {
    forbidden: "Você não tem permissão para editar tarefas agendadas.",
    failed: "Não foi possível salvar a tarefa agendada. Tente novamente.",
  },
  activate: {
    forbidden: "Você não tem permissão para ativar tarefas agendadas.",
    failed: "Não foi possível ativar a tarefa agendada. Tente novamente.",
  },
} as const;

export function scheduledTaskFailure(cause: unknown, action: keyof typeof MESSAGES): string {
  const { forbidden, failed } = MESSAGES[action];
  if (!(cause instanceof ApiRequestError)) return failed;
  // A recusa por dado sensivel vem com o texto pronto, com o tipo.
  if (cause.userText) return cause.userText;
  if (action === "activate") {
    // A ativação não tem corpo: o 400 é o do agendamento sem vez nenhuma pela frente.
    if (cause.code === SCHEDULED_LIMIT_CODE) return LIMIT_MESSAGE;
    if (cause.kind === "invalid_input") return EXPIRED_MESSAGE;
    if (cause.kind === "not_found") return GONE_MESSAGE;
    return cause.kind === "forbidden" ? forbidden : failed;
  }
  // O 409 sem o código do teto é o da mesma `Idempotency-Key` ainda em andamento: o formulário guarda a chave.
  if (cause.kind === "conflict") return cause.code === SCHEDULED_LIMIT_CODE ? LIMIT_MESSAGE : PENDING_MESSAGE;
  if (cause.kind === "forbidden") return forbidden;
  // O 422 é o da `Idempotency-Key` já gasta por outro corpo: a resposta do primeiro envio se perdeu.
  if (cause.status === 422 && action === "create") return SENT_MESSAGE;
  if (cause.kind === "not_found" && action === "edit") return GONE_MESSAGE;
  return cause.kind === "invalid_input" ? REFUSED_MESSAGE : failed;
}
