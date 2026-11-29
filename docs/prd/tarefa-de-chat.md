# Esboço: a tarefa de chat é uma conversa inteira

Status: esboço para revisão, nada implementado (2026-11-28).

## O que muda e por quê

O "+" do Assistente precisa abrir uma conversa nova mesmo com outra em andamento, e a aplicação precisa levar várias
conversas, os passos delas e os processos do Hermes (um cron que chama o app pelo MCP, por exemplo) ao mesmo tempo.

Hoje cada mensagem do chat vira uma tarefa de agente `request` (ADR 0013), e a conversa é uma corrente dessas
tarefas ligadas por `follow_up`. A conversa só existe na tela: fechar o chat ou começar outra perde o que estava à
vista, e por isso o "+" fica travado enquanto um pedido roda.

Com a mudança, **uma tarefa de chat é uma conversa completa**. Cada mensagem nova da mesma conversa acrescenta à
mesma tarefa a mensagem da pessoa e a resposta do agente. No fim, uma tarefa de chat é uma thread inteira, que se
encontra na lista de tarefas e se reabre pelo detalhe.

## Decisões propostas

1. **Tipo novo `chat`.** A tarefa de agente da conversa tem `kind = "chat"`. O `request` continua para o que não é
   conversa: a edição por IA do detalhe, a voz, o pedido de uma tarefa de agente.
2. **A conversa nasce com a primeira mensagem.** O "+" só limpa o chat. A tarefa é gravada quando a primeira mensagem
   sai, já com o esboço que a tela mostra: o título por código da primeira mensagem (`chatTitleOf`: sem o comando
   do começo, sem saudação nem cortesia ("oi", "por favor", "você pode"…), sem a pontuação do fim, com maiúscula
   inicial e cortado em ~40 caracteres numa palavra, com "…"; sem nada que sobre, o começo da mensagem como
   `requestTitleOf`) e o status é `preparing`. Depois do primeiro turno que **deu certo** (turno que falhou ou foi
   interrompido não conta) o modelo melhora o nome, se ele ainda é o de código: descritivo e o mais curto possível
   ("Treinos da semana", não "Monte meus treinos da semana: força na terça…"). O nome que a pessoa deu vale mais, e se o
   modelo falha fica o de código. Por quê: o nome precisa ser bom na hora, sem esperar pelo modelo, e o modelo só é
   chamado quando há uma resposta para nomear.
   O título sai de um job curto, enfileirado quando esse turno termina, com o modelo do agente de roteamento (rápido, sem
   raciocínio): funciona igual nas três rotas, porque o Hermes e o modo modelo respondem texto livre e não devolvem um título.
3. **Cada mensagem é um turno da mesma tarefa.** O turno grava, em `task_entries`:
   - a mensagem da pessoa (`message`, papel `user`);
   - os pensamentos e as ferramentas (`thought`, `trace`);
   - a resposta (`message`, papel `assistant`).

   Cada entrada leva o `turnId`, que é o `clientMessageId` da mensagem. Os passos da rota por passos continuam sendo
   tarefas `step`, ligadas à conversa pela relação `step` e com o `turnId` em `data`.
4. **O status da tarefa é o do último turno.** Enquanto um turno roda, a conversa está em andamento e aparece na
   gaveta de execução. Quando ele termina, o status vira `completed`, `failed`, `cancelled` ou `interrupted` e a
   situação é decidida pela revisão (decisão 9). Uma mensagem nova faz a conversa voltar ao status inicial da rota: `preparing` na rota por passos (o turno ainda não tem destino), `queued` no Hermes e no modelo. (Desvio do texto da spec, que dizia `queued` em todas; ver a ADR 0026, item 4.)
5. **Um turno por vez dentro da conversa, várias conversas em paralelo.** O job do turno leva
   `concurrency_key = <id da conversa>`. A segunda mensagem da mesma conversa espera a primeira terminar, porque o
   Hermes e o roteador precisam da resposta anterior. Conversas diferentes rodam juntas, até `AI_JOBS_CONCURRENCY`
   jobs, que passa a ter 8 como padrão.
6. **A sessão do Hermes é a conversa.** `hermesSessionId(userId, <id da conversa>)` substitui o id do primeiro pedido.
   O contexto da rota por passos (`sessionTurns`) passa a ler os turnos da própria tarefa, não a corrente de
   `follow_up`.
7. **O "+" nunca trava.** A conversa em andamento continua no servidor. O chat abre vazio, com as outras conversas em
   andamento numa faixa no topo (tocar abre a conversa). Elas seguem também na gaveta de execução e, ao terminar, na
   lista de tarefas, de onde se reabrem.
8. **O detalhe aponta para a conversa; a conversa continua no Assistente.** Na lista, a linha abre o detalhe da
   tarefa `chat`, que não desenha a thread. Ele mostra o topo (tipo `chat`, título, situação e status), a seção
   Conversa com a prévia do primeiro pedido e "Continuar de onde parou" (com a hora da última mensagem, e o passo em
   curso enquanto um turno roda) e as Informações: provedor (com o robô do Hermes ao lado numa conversa com ele),
   criada, atualizada, projeto e tags. A prévia é um link: abre o chat do Assistente com a conversa
   carregada (as mensagens e as respostas dela), e o campo continua a mesma conversa. No topo do chat, "Ver tarefa"
   volta ao detalhe. O desenho está no artefato de design "Tarefa de chat".
9. **Revisão pulada por padrão.** (Rodada 3: a opção "Pular revisão" virou os ícones Revisada e Guardada embaixo da última
   resposta do chat, uma escolha de três estados; ver o item 16 da ADR 0026. Revisada ligada é o que o texto abaixo chama de
   "Pular revisão" ligada; Guardada ligada fecha todo turno `bookmarked`, até o que falha; os dois desligados fecham `to_review`.
   A chave saiu das Informações do detalhe.) Cada conversa tem a opção "Pular revisão", que nasce ligada. Ligada, todo
   turno que termina bem deixa a situação em `reviewed` e a conversa vai para Finalizadas. Desligada, o turno que termina
   deixa `to_review`, e a conversa fica em Para agora até a pessoa marcar. Um turno que falhou ou foi interrompido deixa
   `to_review` mesmo com a opção ligada: uma falha nunca some da vista por causa do "Pular revisão". Para mandar uma conversa para revisão, a
   pessoa pede no próprio chat ("manda esta conversa para revisão") ou desliga Revisada no chat; os dois desligam a
   opção e põem a situação em `to_review` na hora. A rota por passos atende o pedido do chat sozinha, na própria API,
   sem o Hermes (duas perguntas do roteador, só numa conversa): ela não depende do Hermes para agir sobre a própria
   conversa. Com o Hermes ou o modelo, o pedido segue pelas ferramentas do MCP.
10. **Modo e modelo são da conversa inteira.** O primeiro turno fixa a rota (assistente da agenda, Hermes ou modelo) e,
    no modo modelo, o provedor, o modelo e o esforço; eles ficam em `data` da tarefa e valem para todos os turnos. A
    linha da conversa e o detalhe mostram a marca do provedor e, numa conversa com o Hermes, o robô do Hermes ao lado
    dela, para se ver de longe que é uma conversa com o Hermes.
11. **Projeto só quando a pessoa pede.** A conversa nasce em `personal`. Ela passa a um projeto específico quando a
    pessoa pede no chat ("coloque esta conversa no projeto Casa"); o agente grava o projeto da tarefa e responde
    qual ficou. Na rota por passos isso também é feito pela própria API, sem o Hermes (a pessoa diz o projeto,
    o servidor o acha entre os dela; se não existe, a resposta lista os que existem).

## API

- `POST /api/requests` sem `sessionId` cria a conversa e o primeiro turno. Com `sessionId` igual ao id de uma tarefa
  `chat`, acrescenta um turno a ela. As rotas `hermes` e `model` seguem o mesmo caminho. O corpo não muda, então os
  clientes de hoje continuam funcionando.
- `GET /api/requests/:id` passa a devolver, para uma conversa, os turnos em ordem, cada um com a mensagem, o status,
  a resposta, o rastro e os passos. É o que o chat lê para acompanhar o turno em andamento e o que o detalhe lê para
  desenhar a thread.
- O cancelamento passa a valer por turno: `POST /api/requests/:id/cancel` cancela o turno em andamento da conversa.
- `idempotency_keys` continua por `clientMessageId`: reenviar a mesma mensagem não abre um segundo turno.

## Concorrência, hoje e depois

| Processo | Hoje | Com a mudança |
|---|---|---|
| Conversas diferentes | Cada mensagem é um job da fila única, até `AI_JOBS_CONCURRENCY` (4) ao mesmo tempo. | Igual, com 8 vagas. |
| Duas mensagens da mesma conversa | Não acontece: o chat trava o envio enquanto há pedido. | Na fila, uma depois da outra (`concurrency_key`). |
| Hermes por cron chamando o app | Pelo MCP, que é HTTP sem estado e chama a API direto (criar e editar tarefas, ler a agenda). Não ocupa vaga da fila e roda junto com tudo. | Igual. |
| Turno longo do Hermes | Ocupa uma vaga enquanto o Hermes trabalha, às vezes por minutos. | Igual. Com 8 vagas, sobram mais para o resto. |

Fica fora do app a concorrência dentro do próprio Hermes (um cron e um turno de chat ao mesmo tempo no mesmo
gateway), que é decidida pelo `hermes-agent` e não foi verificada aqui.

Uma consequência no cliente: o chat desiste de acompanhar depois de 180 s (`PROCESS_TIMEOUT_MS`), mesmo que o turno
siga na fila. Com a conversa sendo uma tarefa, a resposta que chegar depois aparece na thread ao reabrir, sem se
perder.

## Telas

- **Chat do Assistente.** O "+" fica sempre ativo. Uma conversa nova mostra, no topo, as outras que estão em
  andamento, cada uma com o status do turno; tocar abre a conversa.
- **Lista de tarefas e gaveta de execução.** A conversa é uma linha de agente com o ícone do tipo `chat`, o título e
  o status do último turno, e entra nas gavetas como as outras tarefas de agente. Na segunda linha vão a marca do
  provedor (com o robô do Hermes ao lado, numa conversa com ele) e o projeto. Com a revisão pulada, a conversa
  terminada cai em Finalizadas.
- **Detalhe da tarefa de chat.** Substitui, para o tipo `chat`, as seções de hoje (Entradas, Passos, Sessão, Registro
  e o campo do agente no rodapé) pelo topo, a prévia da conversa e as Informações (decisão 8).
- **Chat do Assistente com uma conversa carregada.** As mensagens e respostas da tarefa, na ordem, com "Ver tarefa"
  no topo e o nome de quem responde (Assistente, Hermes ou o modelo) no título.
- **Android.** As mesmas três telas, no mesmo PR ou num PR vinculado (`docs/mobile-parity.md`).

## Migração

Os pedidos antigos continuam como estão: tarefas `request` ligadas por `follow_up`, só de leitura. As conversas novas
nascem `chat`. Converter as correntes antigas fica de fora, a menos que você queira.
