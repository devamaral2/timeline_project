---
status: accepted
date: 2026-12-07
---

# A tarefa agendada guarda o agendamento e cada vez que ela roda é uma subtarefa

> Nota ([ADR 0081](./0081-tarefa-agendada-de-agente-aguarda-ativacao.md)): a tarefa agendada que um agente cria ou edita não roda até a pessoa a ativar; "uma execução não cria tarefa agendada" (abaixo) deixou de ser a proteção: a criada por agente espera a pessoa.

> Nota ([ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md)): a tarefa agendada é um agente com uma linha de `agent_schedules` no `agents.db` (o id da tarefa é o id do agente), e cada execução é uma execução `scheduled-run`; o tipo `cron` e `cron_run` do `app.db` não existem mais. A varredura e a nova tentativa são do worker; o job ainda repete até 3 vezes por tentativa, então o pior caso é 3 por tentativa de execução, 12 no total.

Spec #305, entregue em fatias; esta ADR nasce com a primeira (#307: o tipo, as listagens e a regra dos horários).
Emenda a [ADR 0023](./0023-tarefa-de-agente-status-situacao-gavetas.md) (status, situação e gavetas) e abre uma exceção à
[ADR 0016](./0016-subtarefa-no-lugar-da-sequencia.md) (a subtarefa não muda o status da principal).

## Contexto

O banco já aceitava o tipo `cron`, mas nada o criava, nada guardava um horário e nada o executava. A pessoa quer pedir
que a IA faça algo uma vez no futuro ou numa rotina, e depois ver o que cada vez fez.

## Decisão

1. **Dois tipos de tarefa de agente.** A **tarefa agendada** (`cron`) guarda nome, instrução (a descrição), projeto e
   agendamento. A **execução agendada** (`cron_run`) é uma por tentativa, ligada à agendada pela relação de subtarefa,
   com o status, a resposta e o que criou ou alterou. A diferença é o tipo, não a presença de uma principal.
2. **Onde aparecem.** A tarefa agendada fica na lista de tarefas e no projeto, nunca na agenda nem na lista de pedidos.
   A execução não aparece em listagem nenhuma, só dentro da agendada; assim um APK já instalado não recebe numa lista um
   tipo que não conhece. Nenhuma das duas tem situação nem entra na gaveta de execução. A execução continua legível pelo
   id, como tarefa e como pedido.
3. **O agendamento** tem um modo (`once`, `repeat`, `cron`), data, hora, frequência, intervalo, dias da semana, dia do
   mês, expressão cron de cinco campos e o **fuso** (nome IANA). A regra que diz o que falta preencher, a frase que o
   descreve e os próximos instantes mora em `@repo/timeline`, para o servidor e o web chegarem aos mesmos resultados. A
   data e a hora são de relógio no fuso gravado. Na virada do horário de verão, a hora que o relógio pula roda logo depois
   do salto e a hora que ele repete roda só na primeira passagem. O formulário grava o fuso do aparelho; o chat usa o fuso
   padrão do app. A data é a âncora de toda repetição, e nada roda antes dela: na de por hora, as horas de relógio contam
   sem parar a partir da data e da hora, atravessando os dias (de 5 em 5, depois das 22:00 vêm as 03:00), como os dias e
   as semanas contam a partir da data. Por serem horas de relógio, na virada do horário de verão um dos intervalos sai
   uma hora menor ou maior.
4. **O horário mora com a tarefa, não na fila.** A API guarda o agendamento e o próximo instante devido; a fila de jobs
   continua única e o job, descartável (ADR 0013). Criar a execução e avançar o próximo instante são atômicos; horários
   perdidos viram uma execução só; há no máximo uma execução aberta por tarefa agendada.
5. **O status da tarefa agendada é mantido pelo agendamento**, fora da tabela de transições das outras tarefas de agente:
   `preparing` (nunca rodou), `queued` (aguardando a próxima) e `running` (há execução aberta), indo e voltando quantas
   vezes ela rodar. É a exceção à ADR 0016: aqui a subtarefa muda o status da principal.
6. **A de uma única vez acaba.** Depois da execução (e das novas tentativas), ela termina em `completed` ou `failed` e
   vai para Finalizadas. Editar o agendamento a faz voltar a aguardar. As demais seguem em Contínuas.

## Alternativas rejeitadas

- A execução como `cron` com uma principal: toda listagem e toda regra teria de olhar a relação, e apagar a principal
  transformaria as execuções em tarefas agendadas.
- Execuções sem tarefa, numa tabela própria: o pedido ao assistente é uma tarefa (ADR 0013), e a execução usa o mesmo
  caminho, com entradas, passos e vínculos.
- O próximo horário como um job futuro na fila: o job é descartável e some depois de terminado, e o estado do horário se
  perderia com ele.
- A regra dos horários só no web, repetida na API: as duas divergiriam justamente nas bordas (fuso e horário de verão).

## Consequências

- A migration `0018_execucao_agendada` reconstrói `tasks` com o tipo novo e muda o índice da agenda. A execução que
  existia como `cron` subtarefa de `cron` passa a `cron_run`.
- Desde a segunda fatia (#308) a API cria e lê a tarefa agendada (`/api/requests/scheduled`, sob a mesma permissão de
  mandar um pedido ao assistente) e guarda o agendamento e o próximo instante em `tasks.data`. Ela recusa o agendamento
  incompleto ou sem execução futura, o intervalo menor que 15 minutos e a 21ª tarefa agendada ativa de uma pessoa.
- Desde a terceira fatia (#309) "Executar agora" (`POST /api/requests/scheduled/{taskId}/runs`) cria a execução e a
  manda pelo mesmo despacho de um pedido digitado, sem tocar no próximo horário; com uma execução aberta, responde
  conflito. O ponto 5 vale: a agendada passa a `running` quando a execução nasce e volta a `queued` quando ela termina
  por qualquer caminho, cancelamento incluído. Cancela-se a execução; o cancelamento de pedido recusa a tarefa agendada.
  A execução fica fora dos vínculos mostrados na tarefa e no artefato, como fica fora das listagens.
- Desde a quarta fatia (#310) a própria API dispara: confere as tarefas vencidas ao subir e a cada 30 segundos, e cria a
  execução e avança o próximo instante na mesma transação, contando a partir de agora (o ponto 4). Com uma execução
  aberta o instante fica vencido, e a conferência seguinte ao fim dela roda uma vez. O ponto 6 vale: a de uma única vez
  que já disparou termina `completed` se a execução deu certo e `failed` nos demais casos, o cancelamento incluído;
  "Executar agora" antes do horário não a encerra. As telas releem sem pressa (30 segundos) enquanto só aguardam o
  horário.
- Desde a quinta fatia (#311) a execução que falha ou é interrompida é tentada de novo, no máximo 4 vezes ao todo, 5
  minutos depois do fim da anterior; cada tentativa é uma `cron_run` nova, com o número em `tasks.data`. A tentativa
  pendente (instante e número) também mora em `tasks.data` da agendada, e quem a dispara é a mesma conferência dos
  horários. Não há nova tentativa quando a anterior **pode ter agido**, nem quando a pessoa a cancelou. Pode ter agido a
  que registrou criação, alteração ou exclusão, a que teve o turno recebido pelo Hermes (tenha ele falhado, sumido,
  estourado o tempo ou interrompido) e a em que o modo modelo foi rodar uma ferramenta que grava. As duas últimas gravam
  por MCP, sem ligar nada à execução: por isso ela é marcada em `tasks.data` (`mayHaveActed`) **antes** de o turno sair
  para o Hermes ou de a ferramenta rodar, e a marca vale mesmo que o processo caia no meio. A marca do Hermes só volta
  atrás quando o turno comprovadamente não chegou (conexão que nem se formou, ou recusa 4xx, 429 ou 503 na entrada); com
  a automação desligada ela nem é feita. Nesses casos a nova tentativa continua. Qualquer execução nova toma o lugar da tentativa pendente: o horário
  marcado que vence antes dela (e então conta como primeira tentativa) e o "Executar agora", que também pode ser tentado
  de novo. Enquanto há tentativa pendente a de uma única vez segue em `queued` (ponto 6). O teto de 20 ativas vale aqui
  também: o "Executar agora" numa de uma única vez já encerrada, com o teto cheio, roda sem direito a nova tentativa.
  Enquanto essa execução está aberta a agendada conta como ativa, uma além do teto.
- Desde a sexta fatia (#312) a tarefa agendada se edita e se exclui (`PUT` e `DELETE /api/requests/scheduled/{taskId}`,
  com o mesmo dono e a mesma permissão da criação). A edição troca nome, instrução, projeto e agendamento de uma vez, ou
  só o agendamento (um corpo só com `schedule`, que mantém o resto como está gravado). Só um agendamento diferente do
  gravado é validado: ele recalcula o próximo instante a partir de agora, descarta a tentativa pendente, tira o direito
  a nova tentativa da execução que estiver aberta (ela é do agendamento antigo) e devolve à espera a de uma única vez já
  encerrada, que volta a contar entre as 20 ativas. A exclusão cancela a execução aberta, na mesma transação, e apaga as
  execuções junto; as tarefas e os artefatos que elas produziram ficam.
- A permissão de executar a IA é conferida na entrada da requisição, quando a tarefa agendada é criada ou disparada à
  mão. O disparo no horário não tem sessão e não a confere de novo; a automação ligada continua valendo na execução.
- O que o Hermes e o modo modelo fazem pelas ferramentas MCP não fica ligado à execução: o histórico dela não mostra
  esses itens. Em troca de não duplicar, uma instabilidade passageira depois de o Hermes receber o turno não ganha nova
  tentativa, mesmo que ele não tenha feito nada. A repetição que a própria fila faz de um job com erro passageiro (uma
  conexão derrubada depois do envio, por exemplo) continua reenviando o turno de um pedido comum. O da execução agendada
  não, no Hermes nem no modo modelo: a que volta ao worker já marcada como podendo ter agido não é reenviada e termina
  interrompida.
- As ferramentas MCP do Hermes agem na conta do dono da máquina (ADR 0019; hoje o usuário da chave de acesso que ela guarda, ADR 0070). Com um dono definido, a execução
  agendada de outra pessoa que cairia no Hermes não é entregue: ela falha com uma mensagem que diz o motivo, sem nova
  tentativa. O pedido comum não mudou.
- Numa expressão de poucos minutos, a hora repetida do horário de verão passa sem execuções, uma vez por ano, nos fusos
  que o adotam.
- A busca do próximo instante de uma expressão cron ou de uma repetição mensal salta os meses que a regra não aceita e
  vai até 40 anos à frente, para alcançar os agendamentos raros (29 de fevereiro numa data de semana certa, um mês a
  cada vários anos).
- A criação pelo chat (#313) usa o mesmo caso de uso do formulário: o despacho ganhou o destino `schedule` (o agente
  extrai o agendamento e pergunta o que não foi dito) e o MCP, a ferramenta `create_scheduled_task`. O job do despacho
  pode ser tentado de novo, então a criação é idempotente por turno (a tarefa guarda o turno que a pediu, em
  `tasks.data`) e a resposta fecha a conversa na mesma transação do despacho: uma queda no meio nem cria em dobro nem
  deixa a conversa em `running`. **Uma execução não
  cria tarefa agendada**: o despacho dela nem pergunta por esse destino, o modo modelo sai sem a ferramenta e, como o
  MCP não diz de que pedido veio a chamada do Hermes, a API recusa a criação vinda do MCP enquanto houver execução com
  o turno já enviado ao Hermes (a que só espera na fila não conta). Fica de fora o que o Hermes fizer depois de o app dar a execução por encerrada (cancelada,
  interrompida ou estourado o tempo) e o agendador próprio dele, que só a instrução do turno proíbe.

## Medição do chat no modelo real (#313)

Despacho e agente de agendamento medidos com o JEV e com o modelo que o chat manda por padrão
(`claude-haiku-5-5`, esforço médio), com a tela `agenda` e sem gravar nada. Conjuntos: 30 pedidos de agendamento (6 deles
separados do ajuste) e 40 mensagens que não podem virar tarefa agendada (8 separadas).

Com o texto original, o pedido de agendamento ia com frequência ao Hermes porque `query` ou `write` também respondiam
`yes`; a resposta "me lembra de ligar pro médico amanhã às 9" a uma pergunta do agendamento virava tarefa agendada; e
"todo dia 8 da manhã" era lido como o dia 8 do mês. As três perguntas e o agente passaram a separar pelo critério de
quem age (o assistente ou a própria pessoa). A certeza mínima não mudou.

Despacho e agente juntos (rota certa e agendamento certo), antes e depois do ajuste principal:

| Conjunto | Antes | Depois |
| --- | --- | --- |
| Pedidos usados no ajuste (24 frases, duas execuções) | 30 de 48 | 40 de 48 |
| Pedidos separados (6 frases, uma execução) | 2 de 6 | 4 de 6 |
| Respostas a uma pergunta do agendamento (9 frases, duas execuções) | 16 de 18 | 18 de 18 |

Depois disso o agente não mudou, e as perguntas do despacho tiveram dois ajustes menores, conferidos só no JEV. O
primeiro, na pergunta `schedule`, em todas as frases, uma vez: 25 de 30 pedidos de agendamento. O último, que só
acrescentou casos de `yes` em `query` e `write`, em 38 frases, uma vez. Nenhuma das 40 mensagens que não podem virar
tarefa agendada virou, em nenhuma execução.

Ainda vão ao Hermes pedidos de agendamento perto da certeza mínima, alguns mudando de lado entre execuções ("dia 15 de
cada mês, revisa minhas assinaturas", "me avisa todo dia meio-dia quantas calorias já comi", "agenda aí pra você"). E
uma consulta piorou: "faz um relatório da minha semana agora" ia ao agente de consulta e passou a ir ao Hermes.

Quem **cita "cron" ou "tarefa agendada"** não passa pelo roteador: o despacho manda a mensagem direto ao agente de
agendamento, que ainda pode dizer que não é para criar (aí ela segue pelo JEV). O roteador ficava dividido quando a
instrução criava registros ("uma cron que cria um evento de corrida" saiu `write` 0,51 e `schedule` 0,49, e foi ao
Hermes sem criar nada). Medido no mesmo modelo: 10 pedidos de criação que citam o nome, duas execuções cada, deram
19 de 20 tarefas criadas na hora certa (a que faltou, sem dizer se repete, recebeu a pergunta, nas duas execuções ou numa
delas conforme a rodada), 2 pedidos incompletos receberam a pergunta, e 12 mensagens que citam o nome sem pedir criação
(consultar, mudar, apagar, executar) não criaram nada. As frases que não citam o nome, medidas de novo uma vez antes de
uma troca de palavra nos exemplos do agente, ficaram como antes: 24 de 30 pedidos, nenhuma das 40 negativas virou tarefa
agendada.
- Enquanto o Hermes atende o pedido de quem não é o dono da máquina, o MCP não cria tarefa agendada, nem a pedido do
  dono: o Hermes não diz em nome de quem chama, e a rotina continuaria agindo na conta do dono depois da conversa. Em
  produção ninguém é dono da máquina (não há chave de acesso do dono no Environment).
- A marca de que a execução pode ter agido só é gravada por quem ainda detém o job, na mesma transação em que isso é
  conferido: o worker que ficou parado além da posse não age junto com o que o substituiu.
- Casos raros que ficaram sem tratamento: uma queda entre gravar a execução e gravar a resposta da `Idempotency-Key`
  deixa a mesma chave, repetida depois de a execução acabar, iniciar outra; e, no Android, mudar os campos depois de uma
  resposta perdida cria uma segunda tarefa (o web avisa e não envia).
