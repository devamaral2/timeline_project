---
status: accepted
date: 2027-01-02
---

# A página guardada é um tipo próprio, com metadados

Pedido do dono do repo em 02/01/2027: uma aba na extensão para editar tags, resumo e metadados antes de guardar e, se quiser, criar uma
tarefa com o conteúdo anexado.

## Contexto

A extensão guardava a página com um clique, como nota (`text`). Não dava para dizer nada sobre ela antes de guardar, e o autor só existia
dentro da linha da fonte. Web e Android já reservavam o ícone e a cor de uma página guardada, com o nome `web_clip`, que nenhum dado usava.

## Decisão

1. **`web_page` é um tipo de texto livre**, no lugar da nota. O nome reservado `web_clip` deixa de existir. A migration `0048` muda as
   páginas já guardadas na Leitura diária.
2. **Os metadados ficam em `data.metadata`**, ao lado do texto, só em `web_page` e `youtube_transcript`: `author`, `publishedOn` (um dia) e
   `summary`. O título é o nome do artefato, as tags são as dele, e o endereço continua só na linha da fonte, que identifica a página.
3. **Quem reescreve só o texto não perde os metadados**: `Artifact.revise` os mantém quando o dado novo não os traz; `{}` os apaga.
4. **Guardar de novo soma as tags** e troca os metadados que vieram. Num vídeo que já está na fila, o que a pessoa escreveu entra no
   artefato, e a entrega da transcrição só troca o nome provisório. Já "Atualizar", na aba que guardou, edita o artefato por
   `PATCH /api/artifacts/:id`: as tags e os metadados ficam como estão na tela, e um vídeo não é transcrito de novo.
5. **O servidor monta a tela dos metadados** em `view`, como nos registros; web, Android e desktop a desenham acima do texto.
6. **O resumo não é feito por IA**: vem da descrição da página, e a pessoa o edita. Guardar não gasta modelo.
7. **A tarefa própria é uma segunda chamada**, a `POST /api/tasks` que já existe, com o artefato em `artifactIds`. O conteúdo fica na Leitura
   diária nos dois casos: é por ela que a entrega da transcrição acha o documento. Se só a tarefa falha, a extensão tenta só ela.

## Consequências

- Os schemas são estritos e `byline` saiu do contrato (o autor agora é metadado): a extensão nova não fala com a API velha, e a velha é
  recusada pela API nova nas páginas com autor. O deploy e a extensão recompilada vão juntos.
- A aba do Chrome fecha quando perde o foco. Quem guarda é o service worker, e o que foi escrito fica num rascunho da sessão do navegador.
