---
status: accepted
date: 2026-12-15
---

# Artefatos salvos: Salvos na lista, faixa pelo conteúdo e gesto de guardar

Acrescenta uma coluna **Salvos** ao seletor de tipo da lista de Artefatos
([ADR 0047](./0047-cinco-status-de-tarefa-de-pessoa.md) trouxe o seletor de glifos e o gesto de deslizar; os tipos de
artefato não mudam). A migration `0022_artefato_salvo.sql` é a única mudança de banco.

## Contexto

A lista de Artefatos é repartida por tipo e cada tipo é um painel da faixa de glifos. Quem quer voltar a poucos artefatos de
tipos diferentes (a receita da semana, a nota que vai ser usada na reunião, o resumo que ainda falta ler) tinha de lembrar o tipo
e o dia. O dono pediu um lugar para guardar o que importa, um gesto de deslizar para guardar, e que a lista não excluísse nada:
apagar um artefato é decisão do detalhe.

## Decisão

1. **Salvar é uma marca do artefato, `bookmarkedAt`, e não uma edição.** O artefato ganha `bookmarked_at` (nulo, ou o instante
   em que foi salvo). Guardar e tirar não mudam `revision` nem `updatedAt` (o "quando" da linha continua o da última edição de
   verdade) e não criam revisão. Guardar de novo o que já está salvo mantém o primeiro instante (`coalesce`). O artefato global
   não se guarda: o `CHECK` do banco (`bookmarked_at IS NULL OR user_id IS NOT NULL`) e a entidade recusam.
2. **Uma rota própria: `PUT /api/artifacts/{artifactId}/bookmark`, corpo `{ "bookmarked": boolean }`, resposta 204.** O estado é
   o pedido (idempotente), não um "alternar": repetir o pedido não muda nada, e duas telas abertas chegam ao mesmo lugar. Fica
   fora do `PATCH /api/artifacts/{id}` porque este pede `expectedRevision` e troca o conteúdo; a marca não pode dar 409 por outra
   pessoa ter editado o texto. 404 para o artefato que não existe e para o de outro usuário, como no resto da API (ADR 0083).
3. **Salvos é a primeira coluna do seletor, sempre presente, e o artefato salvo aparece nela e no painel do tipo.** Os painéis
   são Salvos e depois um por tipo presente. Salvos lista do salvo mais recentemente para o mais antigo (`bookmarkedAt`
   decrescente; empate fica na ordem recebida). Sem nada salvo a coluna continua lá, com a contagem 0 e o texto "Nada salvo
   ainda.", para o gesto e o lugar não aparecerem e sumirem. No painel do tipo, o artefato salvo leva a marca "Salvo" (um
   marcador); em Salvos ela não aparece, porque todos os artefatos dali são salvos. A tela abre em Salvos quando há algo salvo
   na primeira leitura; senão, no primeiro tipo, como antes. Depois fica onde a pessoa a deixou.
4. **O gesto é um só, para a direita, e vale o que o artefato é.** Deslizar uma linha para a direita a salva ("Salvar") ou, se
   já está salva, a tira de Salvos ("Tirar de Salvos"); em Salvos toda linha é salva, então o gesto ali sempre tira. Não há gesto
   para a esquerda e nenhuma parada tem efeito destrutivo. No painel do tipo a linha volta ao lugar com a marca trocada (o
   artefato continua no painel); em Salvos, tirar a faz fechar a altura e sair. A coluna de destino toma a cor da ação enquanto
   a linha chega (a marca da identidade para salvar, cinza para tirar). O gesto é o `SwipeRow` da lista de Tarefas, com os
   mesmos tempos, e o `ThreadSwipeRow`/`SwipeableRow` no Android.
5. **A mudança é otimista, e a tela segue a animação, não a rede.** Ao soltar, a gravação parte e a linha fica guardada como
   era (mesma lógica de `useSwipeLeaving`); a lista e as contagens passam ao estado novo quando a linha fecha de volta. Se o
   servidor recusa, o artefato volta ao que era, as linhas se refazem e a tela avisa "Não foi possível guardar a mudança em
   Salvos. Tente novamente." Trocar de painel no meio da animação aplica o estado novo na hora (a linha sai da tela antes de
   avisar que terminou).
6. **Trocar de painel só pela faixa e pela borda da tela.** O arrasto horizontal que começa no meio da lista agora é da linha
   (o gesto), então a lista de Artefatos deixa de trocar de painel "em qualquer ponto": só a faixa e os 24 px de cada borda
   (`pageAnywhere` desligado), como em Tarefas e Threads.
7. **A faixa tem a largura do conteúdo.** Diferente do seletor de status (colunas de largura igual), cada coluna mede o que leva
   (o glifo, a contagem e 14 px de respiro de cada lado) e o espaço que sobra se reparte igual entre elas e as pontas
   (`space-evenly`); sem sobra, ficam 4 px entre as colunas e a faixa anda de lado, mantendo a coluna aberta à vista. O fio de
   2 px mede a caixa da coluna aberta (`offsetLeft` e `offsetWidth` no web; a largura medida de cada coluna no Android) e
   desliza entre as caixas com o dedo. O seletor de status continua com colunas iguais.
8. **Excluir só existe no detalhe do artefato.** Nenhuma linha, folha ou gesto da lista exclui; o detalhe mantém "Excluir" com a
   confirmação de hoje (web e Android).

## Consequências

- `ArtifactDto` ganha `bookmarkedAt?: string` e o contrato `SetArtifactBookmarkInput`; a leitura (`GET`) e as listas trazem a
  marca. O filtro `owned`/fichas da lista estreita Salvos como estreita os tipos (Salvos é uma visão da mesma lista).
- O índice parcial `artifacts_user_bookmarked_idx (user_id, bookmarked_at DESC, id DESC)` serve a leitura de Salvos; ele só cobre
  artefatos salvos, não excluídos e não derivados.
- O Android recebe o mesmo comportamento (`ui/documents`, `domain/artifact/ArtifactSwipe.kt`, `ArtifactList.kt`) e as contas da faixa
  de conteúdo em `ui/tasks/StatusPagerMath.kt`; a decisão do painel, do gesto e do instante é conferida contra o web pela fixture
  `documents-saved`. `docs/mobile-parity.md` tem as linhas.
- Quem salva é a pessoa, pela tela; os agentes e o MCP não salvam artefato (não há ferramenta para isso).

## Revisão (2026-12-15): lista corrida

Decisão do dono: a tela de Artefatos deixa de ter o seletor de tipos e a coluna Salvos. É uma lista só, o mesmo card para todos
os tipos, do atualizado mais recentemente para o mais antigo (a ordem da API), sem divisão por tipo nem por dia. **Substitui** os
itens 3, 6 e 7 acima (Salvos como coluna, trocar de painel pela faixa e pela borda, faixa pela largura do conteúdo).

- Escolher o que ver fica só no menu que abre ao tocar na aba Artefatos (busca e fichas). Os filtros de tipo e de Salvos desse
  menu ficam para o redesenho dele; até lá não há visão só dos salvos.
- O gesto continua (itens 4 e 5): deslizar a linha para a direita guarda o artefato em Salvos ou, no que já está salvo, o tira
  de lá. A linha fica sempre onde está e só troca a marca "Salvo"; nenhuma linha sai da lista pelo gesto.
- O banco, o contrato e a rota (`bookmarked_at`, `bookmarkedAt`, `PUT /api/artifacts/:id/bookmark`) não mudam.
- O Android acompanha na mesma PR; as fixtures que conferem o gesto passam a `documents-rows` e `documents-bookmark` (no lugar de `documents-groups` e `documents-saved`).
