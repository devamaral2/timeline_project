---
status: accepted
date: 2026-12-26
---

# O que o agente escreve com a chave da pessoa passa por uma regra, e o que pergunta é decidido fora do modelo

Spec #569. Completa a [ADR 0066](./0066-vault-com-par-de-chaves.md): o agente nunca lê a chave, mas age com ela.

## Contexto

O papel `coder` recebe as ferramentas do MCP do GitHub, inclusive as que escrevem, e nenhuma regra da pessoa dizia o que ele
podia fazer sozinho. Perguntar tudo também não serve: a pessoa quer que o agente siga no trabalho comum e pare no que tem
consequência. E quem decide não pode ser o modelo, que lê texto de fora e pode ser convencido por ele.

## Decisão

1. **Três níveis**, conferidos em código. **Livre**: o agente faz e segue. **Perguntar**: só com o sim da pessoa. **Nunca**: o
   agente não tem a ferramenta, e tela nenhuma a libera (segredos, permissões, colaboradores, visibilidade, proteção de branch).
2. **A conferência fica em volta da execução da ferramenta**, no worker, antes de a chamada sair, e não em `beforeToolCall`:
   assim vale na chamada direta, no sub-agente e na retomada. Toda ferramenta que escreve com uma chave do Vault passa por ela.
3. **Um catálogo por serviço, em código**, diz de cada ferramenta a operação, o destino tirado dos parâmetros, o padrão e como
   descrever a ação. Ele vale mais que o `readOnlyHint` do servidor. A regra é sobre a operação e o destino, nunca sobre o
   texto que o modelo escreveu.
4. **Na dúvida, pergunta, e nada libera de antemão**: ferramenta de escrita fora do catálogo, parâmetro desconhecido ou destino
   que não dá para determinar. O mesmo vale para mudança em `.github/`, também na branch do agente: um workflow novo roda com os
   segredos do repositório.
5. **A permissão é (pessoa, serviço, operação, destino)** e é lida na hora da chamada. Sem nenhuma, toda escrita pergunta. No
   GitHub o destino é o repositório; a branch entra no nome da operação (do agente, `agente/`; a principal, que o worker consulta
   no GitHub; ou outra), para que liberar o commit numa branch comum não libere o da principal.
6. **Aprovação só por sessão.** Ler, criar e remover permissão, e decidir um pedido, exigem a sessão da pessoa. Chave de
   acesso, chave de dispositivo, token de execução, link público e uma resposta em texto na conversa não aprovam: o texto
   passaria pelo mesmo modelo que pode ter sido convencido (mesmo motivo da [ADR 0081](./0081-tarefa-agendada-de-agente-aguarda-ativacao.md)).
7. **Quem executa o aprovado é o worker, sem o modelo**: com os parâmetros gravados no pedido, conferidos por um resumo
   criptográfico, a chave atual do Vault e uma única vez. Interrompida no meio, a ação fica como resultado desconhecido e não se
   repete.
8. **Cada escrita fica no log da execução** (`external.write`): operação, destino, resultado e o que autorizou, sem os
   parâmetros e sem a chave.

## O que já vale

A regra, o catálogo do GitHub e o registro (decisões 1 a 5 e 8), a permissão pelos **repositórios escolhidos** em
Configurações e o **pedido de aprovação** (decisões 6 e 7). A permissão é uma linha `chosen_repository` por pessoa e
repositório (`external_write_permissions`, no `app.db`), que o worker lê a cada chamada e que vale a linha "Livre" do
catálogo, só nele; lê, grava e remove só a sessão (`/api/ai/repositories`). O que a permissão gravada não libera vira um pedido
no `app.db`: a pessoa decide no cartão do web e o aprovado é executado pelo worker. O que acontece com quem pediu depende de
haver conversa:

- **Numa conversa**, o turno termina no pedido.
- **Sem conversa** (tarefa agendada e qualquer execução sem conversa que use essas ferramentas), o pedido não encerra nada: o
  agente recebe que a ação aguarda a pessoa e segue com o que não depende dela, e a aprovação só executa a ação, sem abrir
  execução nova. Na mesma execução, a mesma chamada (serviço, ferramenta e parâmetros) não vira um segundo pedido, decidido ou
  não. **A execução que abriu um pedido não é tentada de novo** pela varredura, como a que já agiu: a nova tentativa recomeça o
  modelo, que não repete os parâmetros letra por letra, e a pessoa ganharia dois cartões da mesma ação. A próxima ocorrência da
  tarefa é outra execução e pede de novo.

A tarefa agendada recebe o MCP do GitHub quando a pessoa tem a chave guardada, porque é o que escreve com uma chave do Vault.
Uma escrita que saiu também conta como efeito, e a varredura não repete a execução.

Ainda faltam: a continuação da conversa depois da decisão, o vencimento aplicado e o "Sempre permitir".

A API não abre a chave da pessoa, então pergunta ao GitHub **sem chave** se o repositório é público. Sendo público, ou sem dar
para conferir, a escolha só é gravada com o aviso confirmado; o que o GitHub não mostra sem chave (privado ou inexistente) entra
direto. A situação gravada é a do momento da escolha: um repositório que vira público depois não avisa de novo.

## Consequências e limites

- Vale só para as ferramentas. Um comando no computador da pessoa (`git push`, `npm publish`) não tem a chave do Vault e fica
  fora (spec #569).
- As escritas pelas Conexões do Composio (o rascunho do Gmail) ainda não passam pela regra.
- No Firecrawl, abrir um crawl ou uma raspagem continua leitura; criar monitor, interagir com uma página e o resto que o
  servidor não marca como leitura passam a perguntar.
- A lista de ferramentas do GitHub é gravada a partir do código aberto do servidor dele; uma ferramenta nova que o servidor
  hospedado anuncie antes de a lista mudar cai em "perguntar".
- Num repositório liberado, o CI pode rodar o código da branch do agente com segredos. As regras do app não substituem a
  proteção de branch nem o escopo do token no GitHub.

## Alternativas descartadas

- **Confirmar no `beforeToolCall`**: a retomada roda a ferramenta sem passar por ele.
- **Confiar no `readOnlyHint` do servidor**: quem anota é o serviço, e a anotação não diz o destino.
- **Aprovar respondendo na conversa**: a resposta volta pelo modelo.
