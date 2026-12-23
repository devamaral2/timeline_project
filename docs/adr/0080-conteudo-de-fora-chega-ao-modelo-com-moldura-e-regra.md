---
status: accepted
date: 2026-12-23
---

# O conteúdo que não é pedido chega ao modelo com moldura, origem e uma regra só

Completa a [ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md) (a conferência de injeção, que
segue como está) e a [ADR 0052](./0052-compactacao-skills-e-tools-proprias-sem-o-sdk-do-pi.md) (a compactação).

## Contexto

O modelo recebia como texto solto muito do que a pessoa não escreveu naquela mensagem: o resultado das ferramentas, as trocas
anteriores e os registros do app. O resumo da compactação voltava no papel da pessoa, e o pedido original dela saía do contexto:
uma ordem escondida numa página podia passar ao resumo e dali em diante ser lida como pedido. A regra "isto é dado" estava
repetida, com palavras diferentes, em alguns prompts, e faltava em outros.

## Decisão

1. **Um módulo embrulha o texto de fora** (`packages/runtime/src/content-frame.ts`, ADR 0082): `frameContent(origem, texto)` escreve o bloco
   `<conteudo origem="...">` e troca o `<` de qualquer grafia da marca dentro do texto, que assim não a fecha nem abre outra. O
   mesmo módulo guarda a regra em palavras (`CONTENT_RULE`).
2. **A regra entra por construção** em todo prompt de base: no montador dos agentes do pi, no `completeStructured`, no prompt do
   resumo, no prompt do Claude Code e na chamada da roteadora (o worker a põe: `packages/routing` não importa o pacote de agentes).
   `test/arquitetura/regra-do-conteudo.test.ts` guarda a lista de onde nascem prompts e falha com um novo.
3. **O resultado de ferramenta é emoldurado pelo montador**, na vista enviada ao modelo; a transcrição gravada fica crua. Ficam de
   fora as capabilities cujo resultado é instrução do produto (`returnsInstructions`: as skills do papel).
4. **O pedido e o contexto são blocos separados** da mesma mensagem: primeiro o que não é pedido (histórico, registros do app,
   nome da tarefa agendada), já emoldurado, depois o pedido (`context` no laço).
5. **O pedido da pessoa não é resumido.** Na compactação, o bloco do pedido continua inteiro no contexto; o que ia antes dele
   entra no resumo.
6. **O resumo vai numa mensagem do papel do usuário**, com o aviso de que não é da pessoa e dentro da moldura. O modelo que
   resume recebe solta só a fala da pessoa e só registra como objetivo, pedido ou preferência o que ela escreveu.

O prompt de sistema segue fixo entre os turnos da conversa, para o cache valer: o agora e a conversa vão na mensagem.

## Por que o resumo fica no papel do usuário

Nenhum dos outros papéis dá menos autoridade ao resumo:

- **sistema**: uma mensagem de sistema no meio da conversa pesa mais que a do usuário, e os provedores que não a aceitam a fundem
  no prompt de sistema, o que ainda quebraria o cache;
- **agente**: o resumo viraria fala do próprio modelo, e uma mensagem inventada antes de respostas com raciocínio quebra a ordem
  que provedores como a Anthropic exigem;
- **resultado de ferramenta**: exige uma chamada de ferramenta que não houve.

## Consequências

- A moldura e a regra reduzem a chance de o modelo obedecer a um texto de fora; não a eliminam. Elas não substituem o que impede a
  ação (permissão, confirmação, a conferência da ADR 0062).
- A saída das ferramentas do próprio Claude Code fica no laço dele: vale a regra, sem a moldura.
- Um pedido maior que a janela não cabe mais por resumo: a execução falha em vez de trocar o que a pessoa escreveu.
- A origem do que foi lido de fora é gravada nos registros que o agente cria ou edita (ADR 0082); a moldura é posta na hora de
  montar o contexto.
