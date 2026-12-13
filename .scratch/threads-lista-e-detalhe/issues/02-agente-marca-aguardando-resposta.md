# 02: O agente marca e a mensagem nova limpa

**What to build:** Quando o agente do chat termina o turno com uma pergunta para a pessoa, a execução termina em
`awaiting_user`. A próxima mensagem da pessoa na conversa cria a execução nova (o turno seguinte), e a thread passa a
mostrar o status dela. O agente marca por uma ferramenta do worker (`ask_user`, D5), não por adivinhação do texto.

**Blocked by:** 01

**Status:** todo

**Leia antes:** o [README](../README.md) (D1 e D5); `apps/worker/src/agents/chat-turn/`; `packages/agents/src` (onde o turno
grava status e fase); `docs/runbook/agent-runs.md`.

- [ ] Ferramenta `ask_user` no perfil de chat: encerra o turno com a pergunta como resposta e grava `status = awaiting_user`.
- [ ] Só execuções de thread `chat` chegam a esse status; nos outros tipos a ferramenta não existe.
- [ ] A mensagem nova tira a thread de Aguardando resposta: ela lê o status da execução nova. A execução antiga fica em
      `awaiting_user` (o histórico mostra onde o agente perguntou) ou passa a `succeeded`: decidir e registrar na ADR 0046.
- [ ] A situação não muda por causa do status (Aguardando revisão continua sendo só decisão da pessoa ou de
      `send_conversation_to_review`).
- [ ] Teste de integração do worker: turno com `ask_user` → thread `awaiting_user`; mensagem seguinte → thread com o status da execução nova.
- [ ] Runbook atualizado com como conferir.
