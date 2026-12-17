---
status: proposed
date: 2026-12-17
---

# O laço do agente geral fica no worker; o box só executa ferramentas

## Contexto

O agente geral ganhou papéis, MCPs, skills, compactação e codemode (spec #390). O papel `coder` precisa de arquivos, shell e
navegador num ambiente isolado, o box. A primeira versão desta ADR tirava o laço inteiro do worker e o punha num serviço sem
estado dentro do box, ligado ao worker por um WebSocket aberto durante a execução toda.

Esse desenho fazia uma execução depender de três peças vivas ao mesmo tempo (o worker, o socket e o serviço), e cada queda de
qualquer uma gastava uma das 3 tentativas do job. Um trabalho longo do `coder` morria em três deploys, com a transcrição
intacta, e cada queda jogava fora o comando em andamento.

Um teste controlado no `agent-desktop-box` comparou o pi dentro do container com o pi no host e todas as ferramentas dentro
(mesma tarefa de computer use, mesmo modelo, 3 rodadas de cada). As medianas ficaram em 63 s e 253 mil tokens dentro contra
59 s e 230 mil fora, e cada chamada de ferramenta custou ~0,1 s a mais vinda de fora. O lugar do cérebro não pesa. O que pesa é
todas as ferramentas ficarem do mesmo lado: o primeiro teste do dono falhou por ler no host um print salvo no container.

## Decisão

1. O laço (chamadas ao modelo, papéis, skills, MCPs externos, codemode, compactação, `ask_user` e a capability `app`) roda no
   **worker**, que grava a transcrição como sempre gravou. Não há WebSocket nem `persisted`.
2. O **box** (`apps/agent-box`) é um servidor MCP por HTTP que só executa as ferramentas que precisam de isolamento: arquivos,
   shell e navegador. O worker o alcança com o cliente MCP, uma requisição por chamada, com o token da execução e a chave
   `runId:toolCallId`. Todas as ferramentas do `coder` rodam no box, inclusive a leitura de um print.
3. O box guarda um **diário por chamada** no volume do workspace. Uma chamada repetida pela retomada recebe o resultado da
   primeira, ou espera ela acabar, em vez de rodar de novo. O comando não depende da requisição: um deploy do worker não o mata.
   Se o próprio box reiniciou no meio, o modelo recebe "resultado desconhecido".
4. **Um workspace por projeto**, uma execução `coder` por projeto de cada vez e um teto global de execuções no box.
5. Uma queda do box vira erro de ferramenta: a execução segue. Sem box (`AGENT_BOX_URL`), o `coder` roda como `researcher`.
6. **Interrupção de infraestrutura não gasta tentativa.** No SIGTERM o worker devolve o job à fila na hora; o lease vencido conta
   num contador de interrupções com teto próprio.

## Consequências

- O `organizador` e o `researcher` não dependem do box.
- As chaves dos provedores e dos MCPs externos são do worker.
- O `app` segue pelo MCP do app (ADR 0053), agora chamado pelo worker.
- O codemode roda no worker; o `bash` e o `$keep` de um script vão ao box (ADR 0054).
- Detalhes: spec #412 e `docs/tdd/servico-do-agente.md`.
