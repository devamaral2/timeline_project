---
status: proposed
date: 2026-12-17
---

# O laço do agente geral sai do worker para um serviço sem estado

## Contexto

O agente geral roda dentro do worker (`runAgent`, `packages/agents`), com o `pi-agent-core`. O dono quer que ele ganhe MCPs,
skills, instruções por papel e, no papel `coder`, arquivos, shell e navegador. Essas tools precisam de um ambiente isolado: o
container do desktop (`agent-desktop-box`). O worker, por outro lado, já é dono da transcrição no `agents.db`, da retomada
por `toolCallId`, da posse do job e do cancelamento, e isso funciona.

## Decisão

1. O laço (chamadas ao modelo e execução das tools) passa para `apps/agent-service`, um app novo do monorepo.
   - Em desenvolvimento, ele roda no host.
   - Em produção, num container próprio na VPS (a imagem do `agent-desktop-box`), que o worker alcança pela rede interna.
   - O container da API continua com dois processos sob o supervisor (ADRs 0038 e 0039).
2. O serviço **não guarda estado**. O worker manda o papel e a transcrição, por um WebSocket por execução, e grava o que volta.
   A mensagem do assistente é gravada antes de as tools dela rodarem: o serviço espera o `persisted` do worker. Assim a
   garantia de retomada de hoje continua valendo.
3. O worker continua com a posse do job, o cancelamento, o limite de turnos acumulado e a retomada. Uma queda do serviço é
   tratada como queda do worker.
4. Os destinos `query`, `write` e `config`, o modo modelo e o `claude_code` ficam no worker.
5. Sem `AGENT_SERVICE_URL`, o destino `agent` roda no worker como hoje.

## Consequências

- `runAgent` se divide em duas metades: persistência no worker (`RemoteAgentRunner`) e laço no serviço (`runLoop`).
- O serviço precisa das chaves dos provedores de modelo, além das que o worker já tem.
- As tools de domínio não podem mais ler o `app.db` direto: vão pelo MCP do app (ADR 0053).
- Uma conversa com Gmail segue no worker até o Composio chegar ao serviço.
- Detalhes: `docs/tdd/servico-do-agente.md`.
