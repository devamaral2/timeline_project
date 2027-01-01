---
status: accepted
date: 2026-12-29
---

# "Projetos" é a única entrada do código, e o projeto diz onde ele está

Pedido do dono do repo em 29/12/2026: "devemos ter apenas a opção projetos em configurações, quando for criado um novo projeto damos uma
descrição dele e caminho pelo github ou pelo local, não devemos ter a opção Abrir pasta nem repositórios".

Emenda a [ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md) (a tela "Abrir pasta" e o que se grava da ligação) e a
[ADR 0095](./0095-o-que-o-agente-escreve-com-a-chave-da-pessoa.md) (onde se escolhe o repositório em que o agente trabalha sozinho).

## Contexto

Configurações tinha duas entradas para o mesmo assunto. "Abrir pasta" criava um projeto a partir de uma pasta do computador; "Repositórios"
não ligava repositório a projeto nenhum: dava ao agente a permissão de escrever nele sem perguntar. Quem procurava onde pôr o código do projeto
achava uma permissão, e não achava os próprios projetos em lugar nenhum.

## Decisão

1. **Uma entrada, "Projetos"**, no web e no Android: a lista dos projetos, com a descrição e onde está o código, e "Novo projeto". As telas
   "Abrir pasta" e "Repositórios" e as rotas delas deixam de existir.
2. **O projeto novo tem nome, descrição e o lugar do código**: um repositório do GitHub, uma pasta de um computador ou nada. Só o nome é
   obrigatório: `diario` e os projetos que nascem de uma tarefa ou de uma conversa não têm código. Tudo se muda depois, nos detalhes do projeto.
3. **Ligar o repositório é um dado, não uma permissão.** `projects.repository` guarda `dono/nome` em minúsculas e aceita o endereço colado do
   GitHub. Nada é conferido no GitHub e nada muda no que o agente pode fazer: é a única parte que a chave de acesso e o agente também gravam.
4. **A permissão é uma chave à parte**, nos detalhes do projeto, "O agente trabalha sozinho neste repositório": desligada por padrão, só da
   sessão, nas mesmas rotas e com o mesmo aviso do repositório público da ADR 0095. Tirar ou trocar o repositório do projeto **revoga antes** a
   permissão; se a revogação falha, o repositório não muda.
5. **Nenhuma permissão fica sem lugar para se tirar.** "Projetos" lista tudo o que o agente faz no GitHub sem perguntar, também nos
   repositórios que não estão em projeto nenhum. Sem nada liberado, a lista não aparece.
6. **O servidor sabe em que computador o projeto tem uma pasta, e não qual pasta.** `machines.linked_projects` guarda só os ids dos projetos. O app
   os diz no relato (`linkedProjectIds`) e a API os anota ao ligar de longe. O caminho continua só no computador (ADR 0102). Sem o campo no relato (o
   app anterior), o que estava guardado fica.
7. **A pasta se liga a um projeto que já existe.** `POST .../folders/open` recebe o `projectId`, e não mais um nome: quem cria o projeto é
   `POST /api/projects`. Se a pasta não liga (o computador desligou no meio), o projeto fica, a tela diz isso e repete só a ligação.
8. **A mesma pasta pode ser de mais de um projeto** (30/12/2026). A tela diz de qual ela já é e deixa usá-la também: esconder o botão deixava
   a pessoa sem saída. No projeto novo, entrar numa pasta já a escolhe, e "Criar projeto" a usa sem passar por "Usar esta pasta".

## Alternativas recusadas

- **Dar a permissão junto com o repositório do projeto**: ligar um dado passaria a deixar o agente publicar sem perguntar, e o agente, que
  também edita projetos, poderia se dar a permissão.
- **Criar o projeto e ligar a pasta numa chamada só**: a API seguraria a criação por até 15 s à espera do computador, e uma resposta perdida
  deixaria a pessoa sem saber se o projeto nasceu.
- **Exigir a origem do código**: o projeto serve também ao que não é código.

## Consequências

- O agente vê o repositório e a descrição quando lista os projetos (`GET /api/projects`, `list_projects`); eles não entram sozinhos no pedido.
- O app do computador que manda `linkedProjectIds` precisa de uma API que já tenha este campo: o corpo do relato é fechado, e a API anterior o
  recusa. A API sai antes do app.
- O comando `/repositories` do chat ([ADR 0106](./0106-comandos-da-barra-do-chat-e-os-agentes-que-os-atendem.md)) abre "Projetos", onde fica o que o
  agente faz no GitHub sem perguntar; o voltar dele reabre o chat no Android.
- O mesmo repositório pode estar em dois projetos; a permissão é uma só, do repositório, e tirá-lo de um projeto a revoga para os dois.
