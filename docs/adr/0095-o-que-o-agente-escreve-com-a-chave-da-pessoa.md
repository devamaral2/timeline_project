---
status: accepted
date: 2026-12-26
---

# O que o agente escreve com a chave da pessoa passa por uma regra, e o que pergunta é decidido fora do modelo

> Emendada pela [ADR 0103](./0103-projetos-e-a-unica-entrada-do-codigo.md): o repositório em que o agente trabalha sozinho se escolhe nos detalhes do
> projeto, e as permissões se veem e se removem em Configurações > Projetos.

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
   segredos do repositório. A criação de um arquivo cujo caminho tenha `%`, `?`, `#` ou caractere de controle também não se
   libera: o servidor do GitHub põe o caminho na URL sem escapar, e `%2egithub/` chegaria como `.github/`.
5. **A permissão é (pessoa, serviço, operação, destino)** e é lida na hora da chamada. Sem nenhuma, toda escrita pergunta. No
   GitHub o destino é o repositório; a branch entra no nome da operação (do agente, `agente/`; a principal, que o worker consulta
   no GitHub; ou outra), para que liberar o commit numa branch comum não libere o da principal.
6. **Aprovação só por sessão.** Ler, criar e remover permissão, e decidir um pedido, exigem a sessão da pessoa. Chave de
   acesso, chave de dispositivo, token de execução, link público e uma resposta em texto na conversa não aprovam: o texto
   passaria pelo mesmo modelo que pode ter sido convencido (mesmo motivo da [ADR 0081](./0081-tarefa-agendada-de-agente-aguarda-ativacao.md)).
7. **Quem executa o aprovado é o worker, sem o modelo**: com os parâmetros gravados no pedido, conferidos por um resumo
   criptográfico, a chave atual do Vault e uma única vez. Interrompida no meio, a ação fica como resultado desconhecido e não se
   repete. **Só a recusa clara do servidor é falha** (também na escrita livre): prazo, conexão caída, erro interno ou 5xx, ainda
   que devolvido como erro da ferramenta, e resposta que não se entende são resultado desconhecido.
8. **Cada escrita fica no log da execução** (`external.write`): operação, destino, resultado e o que autorizou, sem os
   parâmetros e sem a chave.
9. **Decididos e terminados todos os pedidos de uma execução, a conversa continua sozinha, uma vez**, numa execução nova com
   os resultados dentro da moldura da [ADR 0080](./0080-conteudo-de-fora-chega-ao-modelo-com-moldura-e-regra.md), o mesmo
   agente, e contada como qualquer outra. Quando a resposta do serviço entra, a execução vira origem `tool`; sem ela vale a
   origem que a conversa já tem ([ADR 0082](./0082-origem-do-conteudo-que-o-agente-guarda.md)). A que perguntou deixa de
   aguardar ([ADR 0046](./0046-status-aguardando-resposta-na-execucao.md)), a menos que também tenha perguntado com
   `ask_user` e ainda espere a resposta.
   Os pedidos ficam no `app.db` e as execuções no `agents.db`, sem transação entre os dois: o turno novo tem um id derivado da
   execução que perguntou (`external-writes:<id>`), então repetir a abertura depois de uma queda não abre outro. O aprovado só
   é executado depois de a execução que pediu terminar.
10. **O pedido deixa de valer** em 7 dias, ou quando a execução que o fez é cancelada, apagada (com a conversa, quando há
    uma) ou barrada pela conferência de conteúdo: não pode mais ser aprovado, nem pelo "Sempre permitir", que nesse caso não
    libera nada, não conta entre os que esperam a pessoa, e o cartão diz o motivo, num texto do produto. A barrada anula com
    ou sem conversa: um conteúdo de fora tentava dar ordens ao agente, e o que ele pediu antes não é confiável. **A falha
    comum só anula numa conversa.** Sem conversa a execução que pediu não é tentada de novo, e anular perderia o pedido e o
    trabalho: o pedido segue valendo, e o aprovado roda depois que ela termina. Se todos vencem sem decisão, a execução só
    deixa de aguardar, sem chamar o modelo.
11. **Na mesma conversa, a ação idêntica que ainda está em aberto não vira outro pedido**: o pedido pendente passa ao turno
    mais novo, e o já aprovado só é contado ao agente. Responder em texto e o modelo tentar de novo não executa duas vezes.
    Sem conversa isso vale só dentro da execução: cada ocorrência de uma tarefa agendada pede a dela.
12. **O que a pessoa viu é o que roda**: o merge prende o commit e a branch de destino do PR; a aprovação de uma revisão
    (`APPROVE`), o commit; o disparo de um workflow, o commit da branch ou tag pedida. O cartão mostra, o pedido grava (coberto
    pelo resumo criptográfico) e o worker confere de novo antes de enviar. Se mudou, ou não dá para conferir, nada é enviado e o
    cartão diz o motivo. Entre a conferência e a chamada sobra uma janela: só o merge a fecha (`expectedHeadSha`), porque o
    disparo só aceita o nome da referência e o GitHub aceita uma revisão num commit antigo. Enviar uma revisão pendente publica
    os rascunhos dela, e o cartão avisa que não os mostra.

## O que já vale

A regra, o catálogo do GitHub e o registro (decisões 1 a 5 e 8), a permissão pelos **repositórios escolhidos** em
Configurações, o **pedido de aprovação** na conversa (decisões 6 e 7) e o **"Sempre permitir neste repositório"**. A permissão
é uma linha por pessoa, serviço, operação e destino (`external_write_permissions`, no `app.db`), que o worker lê a cada chamada;
lê, grava e remove só a sessão. Há dois jeitos de ganhá-la:

- o repositório escolhido é a linha `chosen_repository`, que vale a linha "Livre" do catálogo, só nele
  (`/api/ai/repositories`);
- o "Sempre permitir" do cartão é a linha com a operação exata do pedido, no repositório dele, gravada **na mesma transação** da
  aprovação (`POST /api/external-writes/{requestId}/permission`). Operação e destino saem do pedido gravado, nunca de quem
  decide, e a API recusa sozinha o que não cabe liberar: fora do catálogo, `.github/`, parâmetro desconhecido ou destino
  indeterminado. Repositório público, ou que não deu para conferir, pede a confirmação do aviso. A pessoa vê e remove essas
  linhas em Configurações (`/api/ai/permissions`); remover o repositório escolhido não as apaga. No resto é uma aprovação
  comum: passa pelas mesmas conferências de prazo e de execução e a conversa continua do mesmo jeito.

No log, `authorizedBy` diz `rule` (repositório escolhido), `permission` (o "sempre permitir") ou `approval` (o sim àquele
pedido). Os outros pedidos que já esperavam, mesmo iguais ao liberado, continuam esperando a decisão de cada um. O que a
permissão gravada não libera vira um pedido no `app.db`: a pessoa decide no cartão, no web ou no Android, e o aprovado é executado pelo worker.
O que acontece com quem pediu depende de haver conversa:

- **Numa conversa**, o turno termina no pedido e a conversa continua depois da decisão (decisões 9 a 12).
- **Sem conversa** (tarefa agendada e qualquer execução sem conversa que use essas ferramentas), o pedido não encerra nada: o
  agente recebe que a ação aguarda a pessoa e segue com o que não depende dela, e a aprovação (também o "Sempre permitir") só
  executa a ação, sem abrir execução nova. Na mesma execução, a mesma chamada (serviço, ferramenta e parâmetros) não vira um segundo pedido, decidido ou
  não. **A execução que abriu um pedido não é tentada de novo** pela varredura, como a que já agiu: a nova tentativa recomeça o
  modelo, que não repete os parâmetros letra por letra, e a pessoa ganharia dois cartões da mesma ação. A próxima ocorrência da
  tarefa é outra execução e pede de novo.

A tarefa agendada recebe o MCP do GitHub quando a pessoa tem a chave guardada, porque é o que escreve com uma chave do Vault; a que um
agente dela criou, só se ele usa o GitHub ([ADR 0096](./0096-recursos-de-cada-agente-escolhidos-pela-pessoa.md)). Se a chave está
recusada, ou o GitHub a recusa ao conectar, a tarefa segue sem essas ferramentas e o agente é avisado, porque ela pode nem
precisar delas; a recusa no meio de uma chamada, e a de uma conversa, ainda derrubam a execução.
Uma escrita que saiu também conta como efeito, e a varredura não repete a execução.

A API não abre a chave da pessoa, então pergunta ao GitHub **sem chave** se o repositório é público. Sendo público, ou sem dar
para conferir, a escolha (e o "Sempre permitir") só é gravada com o aviso confirmado; o que o GitHub não mostra sem chave (privado ou inexistente) entra
direto. A situação gravada é a do momento da escolha: um repositório que vira público depois não avisa de novo.

## Consequências e limites

- Vale só para as ferramentas. Um comando no computador da pessoa (`git push`, `npm publish`) não tem a chave do Vault e fica
  fora (spec #569).
- As escritas pelas Conexões do Composio (o rascunho do Gmail) ainda não passam pela regra.
- Num servidor que usa a chave da pessoa só é leitura o que ele anota (`readOnlyHint: true`): o `readOnly` do
  `config/mcp.json` não basta, e a ferramenta sem anotação pergunta. Exa, Firecrawl e ai-memory anotam as leituras que o app
  usa (conferido no código dos três; uma leitura nova sem anotação perguntaria até entrar no catálogo).
- No Firecrawl, abrir um crawl ou uma raspagem continua leitura; criar monitor, interagir com uma página e o resto que o
  servidor não marca como leitura passam a perguntar.
- A execução que ainda roda segura o que foi aprovado até terminar.
- A tarefa agendada que falha por outro motivo que não a conferência deixa os pedidos que já fez esperando a pessoa: o cartão
  diz o que vai ser feito e se a execução tinha lido conteúdo de fora ao pedir.
- A conferência barra depois de o pedido existir: o "Sempre permitir" dado enquanto a execução ainda rodava continua gravado,
  porque foi a escolha da pessoa. O pedido aprovado e não enviado é anulado.
- A lista de ferramentas do GitHub é gravada a partir do código aberto do servidor dele; uma ferramenta nova que o servidor
  hospedado anuncie antes de a lista mudar cai em "perguntar".
- Num repositório escolhido, o CI pode rodar o código da branch do agente com segredos. As regras do app não substituem a
  proteção de branch nem o escopo do token no GitHub.

## Alternativas descartadas

- **Confirmar no `beforeToolCall`**: a retomada roda a ferramenta sem passar por ele.
- **Confiar no `readOnlyHint` do servidor**: quem anota é o serviço, e a anotação não diz o destino.
- **Aprovar respondendo na conversa**: a resposta volta pelo modelo.
