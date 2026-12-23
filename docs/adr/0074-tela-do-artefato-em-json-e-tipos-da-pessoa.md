---
status: accepted
date: 2026-12-23
---

# A tela do artefato é um JSON montado no servidor, e a pessoa cria os próprios tipos

O servidor junta o layout com os dados de um artefato e devolve a tela pronta em blocos (`view`). Cada aplicação tem um
tradutor que a desenha com os próprios componentes: React no web, Compose no Android, QML no Linux. Com o mesmo formato, a
pessoa pede no chat um tipo de artefato que não existe, e ele nasce com campos, layout, ícone e cor.

## Contexto

Sono, treino, corrida, esteira e refeição tinham cada um uma tela no web e outra no Android, com as contas repetidas nas
duas; o Linux não mostrava nenhuma. Um tipo novo pedia código, contrato e publicação das três aplicações. A resposta gerada
do chat (ADR 0073) tinha um terceiro desenho, que não era o dos artefatos.

## Decisão

1. **Só o conteúdo é unificado.** O `view` descreve o corpo de um artefato. Navegação, listas, edição e gestos continuam
   nativos em cada aplicação.
2. **O formato é JSON** (`packages/contracts/src/artifacts/artifact-view.ts`, versão 1), com 19 blocos. Texto e número chegam
   formatados e a cor é o nome de um token, nunca um valor: a conta existe num lugar só e o tema continua de cada aplicação.
   A OpenUI Lang fica no chat, onde a tela é escrita aos poucos por um modelo.
3. **A gramática é a dos artefatos que já existiam.** Os blocos saíram das telas de sono, treino e refeição, e as do web
   ficaram iguais às de antes. As telas do chat passam a usar os mesmos blocos; um componente novo parte deles.
4. **O `view` é montado na leitura e nunca guardado** (`@repo/generative-ui/view`), no artefato aberto e na tarefa; as listas
   não o trazem. Ele sai por último, do que quem pede pode ler: montado antes, levaria o trajeto do GPS ao visitante. O MCP do app tira o `view` do que o agente lê (repetiria os dados, com o trajeto
   junto), menos o do registro de um tipo da pessoa, onde estão os nomes e as unidades dos campos.
5. **Um bloco desconhecido não derruba a tela.** A aplicação mostra o `say` dele, se veio. A versão só muda quando um bloco
   que existe muda de sentido.
6. **O tipo da pessoa** mora em `artifact_types`: campos (`fields`) e um layout que aponta para eles. O registro é um artefato
   `custom`, com `{ typeId, values }`. O domínio confere os dois (`custom-rules.ts`) e recusa em frases que o modelo consegue
   corrigir. O tipo nasce com o primeiro registro, na mesma transação, e só muda para uma forma em que os registros que
   existem continuam válidos, e um campo que já tem valor não muda de tipo nem de unidade (só ganha unidade quem não tinha). O nome de um número diz o que se mede: a unidade sozinha ("kWh") é recusada, e onde o nome
   não aparece ao lado, como nas partes, um número sem unidade o leva junto. As partes não repetem cor: a fixa parecida com
   a do tipo sai, em qualquer tema, e a do texto entra de reserva. As tabelas dos tipos e do chat vêm com `roomy`, que
   afasta as colunas; as dos artefatos do app, não.
7. **Quem cria é o chat.** Criar e mudar um tipo é do agente geral, com qualquer **Papel** (ADR 0051) e também na conversa com
   o Gmail ligado; registrar num tipo que existe também é do destino `write`. São ferramentas do worker, não do MCP do app. O
   modo modelo, o Claude Code e a execução agendada não as têm. Nenhuma apaga um tipo: o pedido de apagar vai ao agente
   geral, que diz que não consegue. O caminho rápido da escrita (spec #432) não grava registro:
   antes de qualquer modelo, o código olha o texto do pedido e os tipos da pessoa (`fast-db/own-types.ts`) e deixa com o agente
   de escrita o que pode ser um registro. A regra erra de propósito para esse lado, porque o agente também cria tarefa e nota:
   fora de um pedido de agenda, basta um número que não seja horário ou uma palavra do nome de um tipo.
8. **O cache tem duas camadas.** A leitura de um artefato leva `ETag`, o resumo do corpo inteiro: mudar o layout de um tipo muda
   a tela sem mexer na revisão do registro. No web, os 50 últimos artefatos abertos na aba reaparecem na hora, e a leitura
   confirma ou troca. A cópia fica só na memória, sai com a conta e não existe para o visitante, e é dela que sai o
   `If-None-Match`. A resposta é `private, no-store`: sono e saúde não ficam no cache em disco do navegador.
9. **O que a pessoa guardou passa pela Conferência de conteúdo**, como o resto do que o app devolve ao modelo (origem `app`):
   os nomes, os campos, os layouts e os valores que `list_custom_types` lê, no agente e na escrita, e a recusa de quem grava,
   que repete nomes guardados. Ordens escondidas param o turno; sem resposta do modelo de conferência, o conteúdo fica retido. Na escrita, um pedido que
   pode ser um registro para aí: a resposta diz que não deu para ler os tipos, e nada vira nota nem tarefa no lugar.
   O recibo de criar, alterar e registrar não é conferido: é o que prova que a gravação aconteceu, e por isso só repete o nome
   que a chamada mandou. Repetir a execução não grava um segundo tipo nem um segundo registro (a chave do tipo é a da execução
   e da chamada; a do registro, a da execução com o tipo, o nome e os valores).

## Consequências

- A tela é montada pela API, que passa a importar `packages/generative-ui`; a leitura com `If-None-Match` atravessa o auth com o
  pedido assinado (ADR 0070) e volta como 304.
- Um bloco novo pede o contrato e o desenho nas três aplicações. Um tipo novo, da pessoa, não pede nada delas.
- Montar a tela custa pouco (menos de 0,2 ms na mediana, medido com treinos completos), por isso ela não é guardada. O servidor
  ainda lê o banco para conferir se algo mudou; o que o 304 poupa é a transferência e o desenho.
- Desenhar a página já no servidor do Next ficou fora: a leitura parte do navegador, com a sessão dele.
- O registro de um tipo da pessoa se vê pelo link da agenda, como a nota e o sono.
- O tipo é criado sem uma prévia antes de gravar: a pessoa vê o resultado e pede o ajuste na mesma conversa. Não há como apagar
  um tipo nem editar um registro pela tela.
