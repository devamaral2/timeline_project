---
status: proposed
date: 2026-12-17
---

# O MCP do app atende o serviço do agente, com token por execução, e pessoas de fora

> Nota (2026-12-17, [ADR 0050](./0050-laco-do-agente-no-worker-box-so-ferramentas.md) reescrita): quem chama o MCP do app agora é o **worker**, onde roda o laço do agente (no texto abaixo, "serviço do agente" lê-se "worker"). O token por execução, a chave `idempotency-key: <runId>:<toolCallId>` e a retomada seguem como decididos; só o chamador mudou, e o `ask_user` é uma capability do worker (guarda a pergunta em `run.meta.askUser`), não uma mensagem `awaiting_user` de protocolo. O box (`apps/agent-box`) confere o mesmo token, mas não chama o MCP.

> Nota (2026-12-21, [ADR 0060](./0060-chave-de-acesso-da-pessoa.md)): as pessoas de fora entram com a **chave de acesso**, e não com o bearer do `apps/auth` (item 4): o MCP do app fica atrás do auth, em `/mcp`. O token por execução deixou de ser assinado pelo worker com segredo combinado: quem o assina é o auth, e o MCP o confere pela chave pública ([ADR 0061](./0061-token-por-execucao-assinado-pelo-auth.md)). O caminho antigo (um único token fixo do MCP e o token do worker) saiu na [ADR 0070](./0070-saem-os-segredos-combinados.md).

## Contexto

As tools de tarefas e artefatos do agente geral leem e gravam o `app.db`, que é SQLite e fica fora do container do desktop.
O `apps/mcp` já expõe essas operações sobre a API, mas aceitava um único token fixo e agia sempre como o dono da máquina. O dono quer um MCP só, para o agente e para pessoas de fora com autenticação.

## Decisão

1. O serviço do agente usa o `apps/mcp` para o domínio. As instruções de uso ficam no serviço, e as tools entram sem prefixo.
2. Cada execução leva um **token por execução**, com usuário, execução, projeto, papel e
   validade (assinado pelo auth, ADR 0061). O `apps/mcp` age como aquele usuário.
3. Toda chamada de tool leva `idempotency-key: <runId>:<toolCallId>`. O `apps/mcp` repassa a chave para a API, que já a
   resolve com o `IdempotencyStore` do domínio nas rotas de criação. É o que mantém a retomada segura sem banco no serviço.
   As escritas vão por MCP → API, e não por um job no worker, porque a tool precisa da resposta na hora.
4. Pessoas de fora entram com o bearer do `apps/auth`, conferido pelo gateway (#356), e depois com a chave de acesso (ADR 0060).
5. `ask_user` não é tool do MCP: é uma capability do serviço, que vira `awaiting_user` no protocolo.

## Consequências

- O `apps/mcp` ganha as tools que só o `domain-capability` tem hoje, como `apply_changes`.
- As rotas de atualização que o MCP usa passam a aceitar a chave também, ou provam que repetir dá o mesmo resultado.
