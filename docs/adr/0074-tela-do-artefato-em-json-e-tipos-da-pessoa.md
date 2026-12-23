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
   não o trazem. Ele sai por último, do que quem pede pode ler: montado antes, levaria o trajeto do GPS ao visitante.
5. **Um bloco desconhecido não derruba a tela.** A aplicação mostra o `say` dele, se veio. A versão só muda quando um bloco
   que existe muda de sentido.
6. **O tipo da pessoa** mora em `artifact_types`: campos (`fields`) e um layout que aponta para eles. O registro é um artefato
   `custom`, com `{ typeId, values }`. O domínio confere os dois (`custom-rules.ts`) e recusa em frases que o modelo consegue
   corrigir. O tipo nasce com o primeiro registro, na mesma transação, e só muda para uma forma em que os registros que
   existem continuam válidos.
7. **Quem cria é o chat.** Criar e mudar um tipo é do agente geral; registrar num tipo que existe também é do destino `write`.
   O modo modelo, o Claude Code e a execução agendada não têm essas ferramentas.
8. **O cache tem duas camadas.** A leitura de um artefato leva `ETag`, o resumo do corpo inteiro: mudar o layout de um tipo muda
   a tela sem mexer na revisão do registro. No web, os 50 últimos artefatos abertos na aba reaparecem na hora, e a leitura
   confirma ou troca. A cópia fica só na memória (sono e saúde não são gravados no computador), sai com a conta e não existe
   para o visitante.

## Consequências

- Um bloco novo pede o contrato e o desenho nas três aplicações. Um tipo novo, da pessoa, não pede nada delas.
- Montar a tela custa pouco (menos de 0,2 ms na mediana, medido com treinos completos), por isso ela não é guardada. O servidor
  ainda lê o banco para conferir se algo mudou; o que o 304 poupa é a transferência e o desenho.
- Desenhar a página já no servidor do Next ficou fora: a leitura parte do navegador, com a sessão dele.
- O registro de um tipo da pessoa se vê pelo link da agenda, como a nota e o sono.
- O tipo é criado sem uma prévia antes de gravar: a pessoa vê o resultado e pede o ajuste na mesma conversa. Não há como apagar
  um tipo nem editar um registro pela tela.
