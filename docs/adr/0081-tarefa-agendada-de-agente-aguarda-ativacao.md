---
status: accepted
date: 2026-12-23
---

# A tarefa agendada que um agente cria espera a pessoa ativá-la

Emenda a [ADR 0036](./0036-tarefa-agendada-e-execucoes-como-subtarefas.md) e a
[ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md). Issue #537.

## Contexto

Uma tarefa agendada é uma instrução que a IA roda sozinha, repetidas vezes, sem ninguém olhando. Um agente a criava com o
mesmo poder da pessoa: pelo chat, pela ferramenta do MCP (chave de acesso ou token de execução). Um texto de fora que
convencesse o modelo a criar uma ficava rodando depois de a conversa acabar.

## Decisão

1. **A de agente nasce aguardando ativação.** Ela não roda, não tem próxima execução e não conta no teto de 20 ativas. As
   que aguardam têm teto próprio, também 20, para um agente não encher a lista. O estado é o `enabled = 0` de
   `agent_schedules`, que a varredura já não pegava; não há coluna nem migração nova.
2. **Quem criou vem da credencial, nunca de um argumento.** A sessão é a pessoa; a chave de acesso, o token de execução,
   a ferramenta do chat e qualquer outra coisa são agente. Nenhum corpo tem campo para dizer o contrário.
3. **A regra mora num lugar só**: `AgentsStore.schedules` (`createLimited`, `edit`, `activate`, `startExecution`), onde as
   duas cadeias de criação (API e worker) se encontram. Quem chama só diz o `author`.
4. **Só a sessão ativa** (`POST /api/requests/scheduled/{taskId}/activation`). A ativação confere o teto de ativas e conta
   o próximo horário a partir de agora; a de uma única vez cujo horário passou é recusada até a pessoa a editar.
5. **"Executar agora" é só da pessoa** e, na que aguarda, roda uma vez, sem ativar e sem nova tentativa.
6. **A edição de um agente devolve a ativa à espera**; a da pessoa não muda o estado. A execução do horário que já estava
   na fila de uma tarefa que passou a aguardar não roda, e ela não ganha nova tentativa.
7. **O agente não promete execução**: a ferramenta do chat e a do MCP respondem que falta a pessoa ativar, e o chat mostra
   o cartão da tarefa com o botão "Ativar".

## Alternativas rejeitadas

- Recusar a criação por agente: a pessoa pede pelo chat, e o pedido legítimo se perderia.
- Pedir confirmação dentro da conversa: a resposta viria pelo mesmo modelo que foi convencido.
- Um campo próprio de estado, ao lado de `enabled`: seriam dois jeitos de dizer que a tarefa não roda.

## Consequências

- Hoje as credenciais de agente não editam tarefa agendada (a rota `PUT` não está em `ACCESS_KEY_ROUTES`); a regra da
  edição vale no caso de uso e no repositório, para quando uma ferramenta editar. Quem abrir a edição a um agente deve
  lembrar que a execução lê a instrução **na hora de rodar**: a que já está na fila como "Executar agora" rodaria o texto
  novo.
- A ativação não mostra o que o agente mudou; a pessoa lê a instrução na tela da tarefa.
- O Android mostra o estado e ativa no ticket #538.
