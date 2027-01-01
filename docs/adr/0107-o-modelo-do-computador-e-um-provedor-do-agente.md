---
status: accepted
date: 2027-01-01
---

# O modelo do computador é um provedor do agente, e só a chamada ao modelo vai até ele

Pedido do dono do repo em 01/01/2027: "Precisamos que o modelo que está rodando local seja utilizado pela implementação do PI na aplicação.
Não pode ser apenas a conversa do llama.cpp, devemos ter a possibilidade de ter as skills e tools".

**Substitui** a conversa pura das [ADR 0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md) (decisão 1)
e [ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md) (o turno por ordens, o aceite, `machineId` e
`localMachine`). Emenda a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (`local-model` não se relata mais) e a
[ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md) (o long poll das ordens leva as pastas e as gerações). Segue valendo:
o servidor **nunca** baixa, carrega nem roda esses modelos.

## Contexto

O modelo do computador respondia pelo `llama-server`, sem ferramenta nem skill: pedido para criar um evento de caminhada, dizia que não tinha
acesso ao calendário. O agente do app roda no worker, com o pi; a API e o worker não alcançam o computador, que só sai até o servidor.

## Decisão

1. **O agente fica onde está.** O worker roda o pi, com as ferramentas, as skills, os agentes, as permissões e o registro de qualquer outro
   modelo. Só a chamada ao modelo (`/v1/chat/completions`) vai ao computador. Nenhuma ferramenta roda nele por causa disso.
2. **O computador é um provedor.** `machine-<id do computador>`, com o nome do computador e os modelos baixados nele, no catálogo de cada
   pessoa. Sem chave: vale enquanto o computador está ligado. Entra na conversa, no modelo padrão e no modelo de cada agente. Desligado, a
   escolha fica e o pedido falha com `machine_offline`; o app nunca troca de modelo em silêncio. Não pode ser o Roteador.
   Por isso o caminho rápido do banco (o modelo barato que preenche o comando de um pedido simples) fica de fora: "crie uma tarefa de
   caminhada" vai ao agente, com o modelo do computador, mesmo mais devagar.
3. **A fila.** O worker grava a geração no `agents.db` (`machine_generations`). A API entrega a ordem `generate` (só o id e o modelo) pelo long
   poll do app, que **pega** o pedido (`/claim`, uma vez só) e devolve em pedaços o que o `llama-server` escreveu (`/output`). O worker lê os
   pedaços e os entrega ao pi como a resposta de um `fetch`. A linha some no fim, no cancelamento e na falha. Enquanto espera, o worker dá
   sinal; sem ele por 15 s (o worker caiu), a linha não se entrega nem se escreve mais, e uma varredura a apaga.
4. **Parar e sumir.** Toda resposta da API a um pedaço diz se alguém ainda espera (`wanted`); `false` faz o app interromper o modelo. O app dá
   sinal de vida também enquanto abre o modelo e lê o pedido. Sem pegar em 30 s, `machine_offline`; sem sinal por 45 s, `machine_failed`.
   Nenhum dos dois é tentado de novo sozinho.
5. **Janela de 32 mil tokens.** O app abre o `llama-server` com `-c 32768`. As instruções e as ferramentas somavam mais de 34 mil tokens; num
   modelo de menos de 65 mil de contexto, as ferramentas grandes e raras do agente com papel entram resumidas e o modelo pede os detalhes
   (`tool_details`), o `codemode` e as telas geradas ficam de fora, a conversa anterior e a compactação usam um oitavo da janela, e os dias da
   semana vão contados.
   Ficam perto de 12 mil tokens, sem perder ferramenta nem skill.
6. **Raciocínio.** Os esforços são `none` (responde direto) e `medium` (pensa antes), ligados pelo molde do modelo.
7. **O caminho antigo saiu.** A rota `/turns`, o aceite, a tabela `machine_orders` (migration 0046), o programa `local-model` do app e a conversa
   pura. As conversas antigas continuam legíveis e não se continuam.

## O que isto muda para a pessoa

- A conversa com o modelo do computador é uma conversa do servidor, como com qualquer provedor. Para o rótulo "roda no seu computador" não enganar:
  o texto passa pelo servidor, e o Roteador (que escolhe o destino) e a conferência de conteúdo usam o modelo barato da nuvem (ADR 0062), como nas outras.
- Sem servidor, o modelo do computador não conversa.
- A memória recomendada subiu, pelo contexto maior.

## Alternativas recusadas

- **Rodar o pi no Candeia**: outra cópia das ferramentas, das permissões e das skills, em C++ ou com Node no computador, e o banco fora do alcance.
- **Abrir o `llama-server` para a internet, ou um túnel**: uma porta no computador da pessoa e uma credencial a guardar.
- **Cadastrar o `llama-server` como API personalizada** (ADR 0098): o servidor não alcança o endereço, e a guarda de rede recusa endereço local.
- **Manter as duas conversas**: dois jeitos de falar com o mesmo modelo, um deles sem ferramenta.
