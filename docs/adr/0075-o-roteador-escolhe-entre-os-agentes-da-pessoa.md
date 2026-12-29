---
status: accepted
date: 2026-12-23
supersedes: [0051]
---

# O Roteador escolhe entre os agentes da pessoa

> Emendada pela [ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md): dentro do acesso (item 4), a pessoa liga e desliga
> cada recurso do agente.

Substitui a [ADR 0051](./0051-papel-do-agente-escolhido-pelo-jev.md) e emenda a
[ADR 0046](./0046-status-aguardando-resposta-na-execucao.md), a [ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md) e a
[ADR 0067](./0067-chave-explicita-e-modelo-padrao-da-pessoa.md). Parte da spec #509.

## Contexto

Quem fazia cada pedido era um de três papéis fechados em código, escolhidos pelas ferramentas que o pedido pedia. A pessoa não
via qual respondeu, não criava um agente para um assunto dela nem dizia como ele devia trabalhar. Os agentes dela passaram a
morar no `app.db` (`person_agents`).

## Decisão

1. **O Roteador lê os agentes da pessoa a cada pedido.** Continuam os rótulos de dado sensível, consulta, registro e
   configuração e o caminho rápido do banco. Saem os rótulos de internet e código; entram `conversa` e um rótulo curto por agente
   que recebe pedidos (`agente_1`, `agente_2`...), com o nome e o "Quando usar". O rótulo nunca leva o id nem texto da pessoa.
2. **O texto da pessoa é dado.** O texto de sistema do Roteador é fixo. Os agentes e o contexto vão na mensagem, em blocos
   marcados, uma linha de JSON por item, sem `<` e `>` e com tamanho limitado; o sistema diz que nada escrito ali muda as regras.
   O texto livre passa de novo pelo sanitizador antes de ir a um modelo.
3. **Contexto.** O Roteador recebe o pedido anterior da conversa e o nome de quem o respondeu, para "continua" ficar com o mesmo
   agente. O pedido anterior recusado por dado sensível não vai.
4. **O acesso continua sendo o papel.** O que o agente pode usar é `organizador` (só o app), `researcher` (app e internet) ou
   `coder` (app, internet e código), e é ele que vai no token da execução e no box. Agente com acesso a código sem box roda como o
   `coder` sem box.
5. **"Como trabalhar" vem depois das regras do papel**, como preferência da pessoa: soma a elas, não as substitui nem amplia o
   acesso.
6. **A decisão guarda o retrato do agente** (id, nome, ícone, papel, como trabalhar e modelo) na `routing.decision`. A nova
   tentativa usa o retrato, sem chamar o Roteador de novo, e a conversa antiga mostra o nome da época. Cada turno lido diz o id, o
   nome e o ícone de quem respondeu.
7. **Na dúvida, a Conversa.** Sem resposta, resposta fora da lista, agente removido enquanto o Roteador escolhia ou pessoa sem
   agentes: responde a Conversa, com o app e a internet (`researcher`), nunca com código.
   Pedido que só um agente da lista pode fazer não é dúvida: vai a ele (item 9).
8. **Sem agente**, como antes: conversa com o Gmail ligado, tarefa agendada, voz, edição de item e modo modelo.
9. **O que a tarefa precisa vem antes do assunto** (28/12/2026). O Roteador vê primeiro o que a tarefa precisa usar (internet,
   código, arquivos, navegador, tela do computador), descarta o agente que não o tem e só então decide pelo "Quando usar". Antes o
   assunto mandava, e "consigo usar computer use aqui?" ia à Conversa, que respondia que o app não tem isso, porque o "Quando usar"
   do Programador só fala de código. A pergunta sobre poder fazer algo vai a quem o faz; em produção ela liga o computador da pessoa,
   como qualquer pedido desse agente. A tela inteira passa a ir no que o agente pode usar, separada do navegador.

## Emendas

- **ADR 0046, item 8 (só o agente do chat pergunta).** O Roteador também pergunta (#514): com o rótulo `perguntar`, uma segunda
  chamada devolve a pergunta e de duas a três opções, e a execução acaba em `awaiting_user`. Tocar numa opção vai direto ao
  agente dela; escrever outra coisa volta ao Roteador sem o rótulo `perguntar`, então nunca há duas perguntas seguidas. Se a
  segunda chamada falhar, responde a Conversa. A opção tocada leva a referência da pergunta, conferida na API (pergunta,
  conversa e pessoa). A resposta usa o pedido original pelo histórico da conversa e não passa pelo caminho rápido do banco.
- **A pergunta segue em aberto enquanto não houver resposta.** Se todo turno depois dela falhou ou foi cancelado (o pedido de
  cancelamento já conta), a API aceita de novo a mesma referência, web e Android a mantêm em "Tentar de novo" (o turno lido a
  traz, `answerTo`) e a resposta escrita procura a pergunta por cima desses turnos, sem perguntar outra vez. Fora disso é 409.
  A conferência é feita na transação que grava o turno, antes da vaga grátis: de duas respostas ao mesmo tempo, uma vale.
- **ADR 0062.** O item 4 (os destinos de antes, por um rótulo) passa a ser o item 1 daqui; a falta de resposta continua indo ao
  agente geral como `researcher`. A conferência continua sempre ligada (itens 6 e 7): o Verificador da pessoa muda nome, ícone e
  modelo, nunca as instruções da conferência. Removido, ou com um modelo que não respondeu, vale o modelo do app, e sem veredito
  o conteúdo continua retido (#513).
- **ADR 0067, item 2.** A ordem do modelo ganha o agente na frente: o do agente, o da conversa, o padrão da pessoa, o grátis
  (#513). Modelo de agente que não dá para usar falha com os erros que já existem, dizendo o nome do agente; nunca cai em outro
  calado. O Subagente, sem modelo ou removido, segue o de quem o chamou.

## O modelo de cada agente (#513)

- **Depois do Roteador, o modelo é decidido de novo**, pela mesma `decideModel`, com o do retrato gravado. A nova tentativa
  usa o retrato, então responde com o mesmo modelo. O registro de uso passa a `own` com o provedor e o modelo dele, e a vaga
  grátis volta (também quando o modelo não dá para usar e a execução falha).
- **Agente no Claude (local)** faz o turno pelo caminho desse provedor, só para o dono da máquina, com o nome e o "Como
  trabalhar" dele no prompt de sistema. Lá valem as ferramentas do próprio Claude do dono, qualquer que seja o acesso do
  agente. O turno não usa nem troca a sessão da conversa: a conversa anterior vai no texto.
- **Subagente.** O modelo e o "Como trabalhar" são resolvidos num lugar só (`model-choice/helper`), na hora de delegar, com a
  chave da pessoa. Modelo que não dá para usar encerra a execução com o nome do agente. No Claude (local) ele não roda.
- **Verificador** (`model-choice/checker`). Só o modelo e a chave mudam; o texto de sistema, as respostas aceitas e as
  condições de privacidade são os da porta. Imagem vai sempre ao modelo de visão do app.

## Consequências

- O nome e o "Quando usar" dos agentes saem da máquina para o modelo do Roteador, sem coleta e com retenção zero, como o pedido.
- Uma descrição hostil só atrapalha a escolha da própria pessoa: os rótulos são uma lista fechada e o dado sensível de forma
  reconhecível é barrado antes, sem modelo.
- A `routing.decision` ganha `agent` e perde `tools`: o log de antes dos agentes da pessoa não tem leitura própria.
- O Ultracode de cada modelo do Claude (local) é deduzido: o programa só responde pelo modelo da sessão, e essa resposta vale
  nos modelos que têm o nível `xhigh`.
- O quanto o Roteador acerta com este texto de sistema **não foi medido**: os casos da avaliação foram reescritos
  (`test/model-eval`), e a medição com o modelo de verdade é paga e fica com o dono.
