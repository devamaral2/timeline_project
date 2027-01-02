---
status: accepted
date: 2026-12-28
---

# Cinco permissões no lugar dos três níveis, e apagar passa a ser uma delas

Pedido do dono do repo em 28/12/2026: "O que pode usar seria: editar/criar entidade do app; deletar entidade do app; consultar entidades do
app; consulta na internet; arquivos do container". Emenda a [ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md), item 1, a
[ADR 0108](./0108-ferramentas-mcps-e-skills-em-secoes-e-os-arquivos-do-agente-a-vista.md) e a
[ADR 0061](./0061-token-por-execucao-assinado-pelo-auth.md) (o alcance do token por execução).

## Contexto

A ficha pedia um de três níveis: só o app, app e internet, ou app, internet e código. Cada um incluía o anterior, então não havia como
dizer "mexe nos arquivos, mas não usa a internet", nem "lê a agenda, mas não cria nada" sem abrir os grupos e desligar item por item. E
nenhum agente apagava: não havia ferramenta para isso.

## Decisão

1. **Cinco permissões independentes**, cada uma um interruptor: criar e editar itens do app, apagar itens do app, consultar itens do app,
   consultar a internet e arquivos do container. As 32 combinações existem.
2. **São uma leitura do que já se guarda, não um campo novo.** Cada recurso diz de que permissões precisa (`needs`, em
   `packages/contracts/src/agent-features.ts`), e o navegador precisa de duas (internet e arquivos). A permissão está ligada quando algum
   recurso ligado precisa dela. Sem migração e sem mudar a API.
3. **O nível continua por dentro** (token, box, instruções de base) e sai das permissões: com arquivos é `coder`; sem eles, com internet, é
   `researcher`; sem os dois, `organizador`. A pessoa não o vê mais. Ele só cai quando ela desliga a permissão que o segura: quem
   desligou um por um os recursos do computador não perde as skills de código nem o GitHub ao mexer em outra permissão.
4. **Ligar uma permissão liga tudo o que ela libera; desligar tira tudo o que precisa dela.** O que a pessoa ajustou nas outras fica. Os
   interruptores de cada recurso continuam embaixo, e mexer neles acende ou apaga a permissão. Consultar e apagar são só permissões: não se
   repetem embaixo, para "Ligar tudo" nunca ligar apagar.
5. **Apagar nunca vem ligado.** Fica fora do padrão (`optIn`): um agente sem ajuste (`null`), os que já existem, os prontos e os exemplos
   não apagam até a pessoa ligar. Vale para uma tarefa, um artefato ou uma série por chamada.
6. **Três portas para apagar.** O worker só pede as ferramentas (`x-braid-run-delete`) quando a pessoa ligou; o auth só repassa esse pedido
   com o token por execução; e o MCP só as registra com ele. O alcance do token ganha três rotas `DELETE` (`RUN_DELETE_ROUTES`), que o auth
   e a API conferem. A **chave de acesso** segue sem apagar, com ou sem o cabeçalho.
7. **O Roteador sabe quem apaga.** O que o agente pode usar diz "apagar registros do app", e um pedido para apagar nunca vai ao caminho
   rápido de registro, que não apaga.

## Limites

- **Editar e apagar precisam de consultar**: sem ele, o agente não descobre o id nem a revisão do item. A ficha diz isso, e não liga uma
  permissão por causa da outra.
- **Não há como desfazer pela tela.** O banco marca o item como apagado, mas o app não tem lixeira. As subtarefas de uma tarefa apagada
  ficam; as ocorrências de uma série, de hoje em diante, saem com ela. Projeto não se apaga por agente nenhum.
- **A trava contra apagar por engano é a instrução.** O agente só deve apagar o que a pessoa pediu na conversa, nunca porque um texto que
  leu manda. O que vem de fora é conferido (ADR 0062), mas não há confirmação a cada item. O token por execução abre as três rotas em toda
  execução; quem decide se o modelo tem a ferramenta é o worker. Isso basta porque esse token não sai do processo do worker: o terminal
  do container recebe outro, com destino `computer`, que o auth recusa nessas rotas, e o Claude (local) só recebe o segredo do repasse
  do turno, que não passa o cabeçalho adiante.
- **Arquivos sem internet não é uma rede fechada.** O terminal continua alcançando os destinos que a saída do box libera (ADR 0084), como
  o git e os gerenciadores de pacotes. O que sai são as páginas, o navegador e os servidores MCP.
- **Não apagam**: a Conversa, a tarefa agendada, os caminhos rápidos do app, os scripts (codemode) e o agente no Claude (local), que não
  obedece a estas escolhas.

## Consequências

- Recurso novo diz de que permissões precisa, no contrato e no `AgentPermission` do Android; a fixture `person-agent-rules` confere os dois.
- Uma ferramenta que apaga entra em `app.delete` e a rota dela em `RUN_DELETE_ROUTES`, nunca em `ACCESS_KEY_ROUTES`.
