package app.braid.mobile.domain.chat

/** A rota da conversa com o Claude Code da máquina da pessoa (ADR 0032), como a lista e o detalhe a nomeiam (`lib/tasks/local-chat.ts` do web). */
const val LOCAL_ROUTE_NAME = "Claude (local)"

/** Por que o campo de mensagem da conversa local fica desligado: só o computador de origem roda o `claude`. */
const val LOCAL_READ_ONLY_TEXT = "Só o computador de origem continua esta conversa. Aqui você pode lê-la e mudar a situação."
