---
status: accepted
date: 2026-12-12
supersedes: [0020]
---

# O roteamento (JEV) é um pacote, e a decisão dele é uma atualização da execução

Substitui a [ADR 0020](./0020-jev-com-tres-perguntas-e-agente-unico-de-escrita.md). As decisões dela que seguem valendo
estão repetidas aqui, com o novo dono; as que falavam do Hermes e do `RequestStore` não valem mais. Usa o vocabulário e a
execução da [ADR 0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md).

## Contexto

O JEV de entrada, os agentes de consulta e de escrita e o despacho para o Hermes eram código da API (`api-core/requests`),
acoplados ao `RequestStore` (`handToHermes`, `handToModel`) e aos passos como tarefas de agente. Com a IA no worker, a
decisão de rota precisa rodar fora da API, sem banco e sem tocar o domínio, para ser testada com um modelo falso e para a
decisão ficar registrada de um jeito que a tela e o histórico possam ler.

## Decisão

1. **O roteamento é o pacote `packages/routing`**: sem banco, sem `@repo/domain`, sem `@repo/agents` e sem pi (as
   fronteiras são de `test/arquitetura`). Ele não chama o JEV nem lê o relógio: recebe portas. `decideRoute(entrada,
   { complete, clock, signal })` devolve a `RoutingDecision`; quem injeta `complete` (o cliente do JEV) é o worker.
   `packages/voice` é irmão dele, também sem banco nem pi, e faz o que a voz fazia na API: `parseSpokenCommand(fala,
   { complete, now, timeZone })` transforma a frase dita no comando estruturado, e `parseFoodDescription`, a descrição
   de um alimento em campos.
2. **Três perguntas de sim ou não, numa chamada, e certeza mínima de 0,7.** Continua o desenho da ADR 0020: `query`, `write` e
   `config`; um único `yes` certo escolhe o destino, três `no` são uma tarefa de agente e um `yes` incerto, mais de um `yes` ou
   o JEV fora do ar também vão ao agente. A medição que justificou o 0,7 (nenhum destino errado em 115 frases) é a da
   ADR 0020, e não foi repetida nesta troca de código. As perguntas que a ADR 0020 deixara como legado (`schedule`,
   `conversation_project`, `conversation_review`) **não são feitas**: esses pedidos vão ao agente, que tem as ferramentas de
   agendar e de organizar a conversa (ADR 0040, item 4).
3. **O JEV não é o OpenRouter.** O cliente do worker (`chat-turn/jev/jev-completion.ts`) faz `POST` em
   `https://api.typesafe.ai/v1/systemone` com `{ model: "jev-latest", state, questions }`, `Authorization: Bearer
   $JEV_API_KEY` e prazo de 8 s, e converte `probabilities[escolha]` na probabilidade de cada pergunta. A chave é lida do
   ambiente do worker a cada turno (`JEV_API_KEY`, já declarada em `.env.example`, `turbo.json` e no escopo `api-runtime`
   do 1Password, que o worker compartilha). **Sem a chave, o pacote levanta `RoutingUnavailableError("no_api_key")` e todo
   turno vai ao agente geral**; falha do provedor é `RoutingUnavailableError("provider")` e tem o mesmo destino.
4. **Os destinos são do worker** (`apps/worker/src/agents/chat-turn/destinations/`, uma pasta por destino):
   - `query`: o agente de consulta (a ferramenta `query_sql`, no máximo 50 linhas, só leitura);
   - `write`: o agente de escrita único da ADR 0020 (itens 4 a 6 e 8 dela: a lista curta inteira, quem liga é o agente, os
     relatos-guia como regra), agora sobre `apply_changes` (um lote atômico) e sem a segunda chamada de escrita;
   - `config`: o modo modelo (ADR 0040, item 5), com o modelo padrão do ambiente, e **sem modo modelo possível** (sem chave de
     provedor, ou o gate do dono fechado) o destino é o agente, com motivo `model_unavailable`;
   - `agent`: o agente geral com todas as capabilities, destino de toda tarefa de agente e de tudo o que o roteador não
     reconhece.
   Um turno com `route: "model"` no payload (o usuário escolheu um modelo) **não consulta o JEV**. O prefixo `fallback:`
   vira uma `forcedDecision` para o agente, sem consultar o JEV e sem o prefixo na mensagem. `/modelo`, `/claude` e os outros
   comandos são do cliente.
5. **A decisão é uma atualização**, `routing.decision { destination, confidence, answers, latencyMs, model, source }`, gravada
   no log da execução do turno. `source` diz de onde veio (`jev`, `fallback` ou `forced`, com um `reason` quando é fallback). A tela de detalhe da
   execução mostra a decisão na aba "Processo". Não há mais uma tabela ou rastro de despacho de pedido, nem `dispatch` na
   entrada de resultado do turno.
6. **O título da conversa corre ao lado do roteamento**, para todo destino, com o modelo padrão do ambiente (ADR 0042).

## Alternativas rejeitadas

- **Manter o roteamento dentro do worker, sem pacote.** A ADR 0020 mostrou que as perguntas e a calibração mudam por medição,
  e medir pede a decisão sem banco nem domínio. Um pacote com portas se testa com um modelo falso e se mede sozinho.
- **Pôr o JEV atrás do mesmo `completeStructured` do pi.** O JEV não é um modelo de chat: ele responde probabilidades de
  escolhas, num protocolo próprio. Um adaptador pequeno na borda (a porta `StructuredCompletion`) é mais claro do que torcer
  o `completeStructured` para o formato dele.
- **Voltar à pergunta por operação e por entidade.** Foi a decisão que a ADR 0020 desfez, com as medições dela.

## Consequências

- Mudar uma pergunta ou o limiar é uma mudança em `packages/routing`, medida contra o JEV real, sem tocar o
  worker; trocar de provedor de roteamento é trocar o adaptador.
- Todo turno com roteamento deixa o destino, a certeza, as respostas e a latência no log: dá para auditar por que o pedido
  foi ao agente, em vez de ao agente de escrita.
- O ambiente de testes não chama o JEV: o e2e e os testes do worker entregam respostas por palavras de roteiro
  (`jev-query`, `jev-write`, `jev-config`, `jev-incerto`, `jev-fora`).
- A medição da ADR 0020 foi feita com o JEV chamado pela API, com os mesmos dados; as frases de "evento" e "projeto" que ela
  cita seguem sendo o ponto fraco conhecido.
