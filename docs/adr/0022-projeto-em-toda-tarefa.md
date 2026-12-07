---
status: accepted
date: 2026-11-26
---

# Projeto em toda tarefa

Spec 51. Esta ADR registra só a decisão dos projetos; o status de agente, a situação, as quatro gavetas e a gaveta de execução da mesma spec têm as suas decisões ao lado.

Em 2026-11-27 o projeto padrão passou a se chamar `diario` (era `personal`) e a marca passou a mostrar as iniciais do
nome: uma ou duas letras, "D" no `diario`, que segue neutro. A migration `0014_projeto_padrao_diario` renomeia o de cada usuário e troca a trava do nome; um projeto que a
pessoa tenha criado com o nome `diario` passa a `diario (antigo)`, com as tarefas que já tinha. A coluna e o campo
`personal` do contrato continuam com esse nome: eles só dizem qual é o projeto padrão.

Em 2026-12-04 os quadrados sólidos com iniciais foram substituídos por glifos de linha pura em SVG (`16×16`, traço `1,4`,
sem caixa nem borda) definidos em `PROJECT_GLYPHS` / `projectGlyphId` (`packages/theme/src/project-mark.ts`): o `diario`
(`personal`) usa sempre o glifo `wave` na cor neutra (`--muted-foreground`), e os demais projetos escolhem
deterministicamente entre os outros 15 glifos pelo hash DJB2 do nome, mantendo a cor determinística via `hueForTag`.

Em 2026-12-05 passou a ser possível editar o glifo e a cor de qualquer projeto na tela de detalhes do projeto (Web e
Android) com opções predefinidas: 16 glifos (`PROJECT_GLYPHS`) e 8 cores específicas (`PROJECT_COLORS`: `teal`, `blue`,
`violet`, `rose`, `coral`, `amber`, `green`, `neutral`), além de `null` para voltar à escolha automática. A migration
`0010_glifo_e_cor_do_projeto` acrescenta as colunas opcionais `glyph` e `color` na tabela `projects`, expostas via
`ProjectDto` e atualizadas via `PATCH /api/projects/{id}`.

No mesmo dia o catálogo cresceu para 174 glifos em 10 categorias (`PROJECT_GLYPH_CATEGORIES`: formas, rostos e pessoas,
natureza e clima, comida e bebida, atividades, lugares e viagens, objetos, tecnologia, plataformas e interface), com busca
sem acentos na escolha. `NAMED_PROJECT_GLYPH_IDS` continua com os 15 glifos geométricos originais, então o glifo automático
de um projeto que nunca escolheu um não muda; os 158 novos só entram pela escolha manual. O `CHECK` de `projects.glyph` é
ampliado pelas migrations `0011_mais_glifos_do_projeto`, `0012_mais_formas_do_projeto` (12 formas: quadrado, triângulo,
pentágono, octógono, círculo, camadas, zigue-zague, chevron, pontos, cruz, diagonal e arco) e
`0013_mais_formas_do_projeto` (outras 30: hexágono, retângulo, quadrado arredondado, paralelas, ângulo, soma em caixa,
menos, igual, porcentagem, cerquilha, infinito, cone, elipse, cápsula, losango com eixos, quadrados concêntricos, três
colunas, escada, forma T, forma U, estrela de seis pontas, triângulos invertido e lateral, meio quadrado, esfera,
colchetes, setas para cima, para a direita e diagonal, e xadrez). `PROJECT_GLYPH_IDS` nos contratos, `PROJECT_GLYPHS` na
API e o catálogo do app Android (gerado de `packages/theme` por `scripts/mobile/generate-project-glyphs.ts`) seguem a
mesma lista.

Em 2026-12-07 a [ADR 0034](./0034-backend-dono-da-marca-do-projeto.md) substituiu o item 6: o backend passa a ser o dono
da marca do projeto, com o catálogo no banco da API.

## Contexto

Com agentes trabalhando em vários projetos ao mesmo tempo e as tarefas pessoais no meio, a lista mistura tudo: não há
como dizer a que frente de trabalho uma tarefa pertence. O glossário usava "projeto" como imagem da tarefa longa, o que
atrapalha dar o nome a quem de fato agrupa tarefas.

## Decisão

1. **Toda tarefa, de pessoa ou de agente, pertence a um projeto.** `tasks.project_id` e `recurrences.project_id` são
   obrigatórios, com chave estrangeira sem `cascade`: um projeto com tarefas não se apaga. A tabela `projects` guarda
   `user_id`, `name`, `personal` (a marca do projeto padrão), e as datas.
2. **O nome tem de 1 a 60 caracteres sem os espaços das pontas e é único por usuário sem distinguir maiúsculas**
   (índice único sobre `lower(name)`). Cada usuário tem no máximo um `diario` (índice único parcial), e o nome dele é
   sempre `diario`.
3. **`diario` é o padrão.** A migration cria um para cada usuário que já tem tarefa ou série e preenche as duas colunas
   antes de torná-las obrigatórias. Para os demais, ele nasce na primeira necessidade, sob a trava por usuário que já
   existe (`lockUser`), e uma vez só mesmo com duas gravações ao mesmo tempo.
4. **A resolução do projeto mora num módulo só** (`resolveProjectId`, em
   `apps/api/src/infrastructure/persistence/projects/resolve-project.ts`), e as duas funções que inserem tarefa
   (`insertTaskAggregate` e `insertAgentTask`) e a que insere série (`insertRecurrenceAggregate`) passam por ele: criação
   pela pessoa, nascimento de pedido, passos, cálculo de alimento, tarefa criada por voz, ocorrência de série e lote do
   agente de escrita. A primeira regra que se aplica vale, nesta ordem: o `projectId` da entrada (que precisa ser do
   usuário, senão `ProjectNotFoundError`, 404; `null` pede o `diario` de propósito); o projeto do pedido, para o passo
   e para a tarefa ou série que o pedido cria pela rota por passos (o lote do agente de escrita leva o `requestId`); o
   projeto do primeiro pedido
   da sessão; o projeto da tarefa sobre a qual o pedido de edição foi feito; o projeto da série, para a ocorrência; e
   `diario` para o resto. Uma regra que não acha o que procura (o pedido sumiu, a tarefa alvo foi apagada) passa
   adiante. O pedido de voz e o cálculo de alimento não trazem regra e ficam em `diario`. O projeto de uma tarefa de
   agente não muda depois que ela nasce.
   O conteúdo guardado (ADR 0021) não tem regra própria: a página guardada, o pedido de transcrição de vídeo e a Leitura
   diária que eles acham ou criam passam por `insertTaskAggregate` e caem em `diario`.
5. **O cartão da tarefa e o pedido trazem sempre o projeto**, como `{ id, name, personal }`. O esquema dos contratos
   recusa o cartão e o pedido sem ele. `GET /api/projects` devolve os projetos do usuário, `diario` primeiro e os
   outros por nome, e cria o `diario` de quem ainda não tem nenhum.
6. **A marca do projeto é uma regra pura**, em `packages/theme` ao lado da regra que dá a cor das tags
   (`projectInitials`; a cor sai de `hueForTag` e dos tokens de tag, sem função própria), compartilhada com o Android por fixture. As iniciais são as das duas
   primeiras palavras (separadas por espaço, `_`, `-`, `.`, `/` e pela passagem de minúscula para maiúscula); um nome de
   uma palavra só tem uma inicial. O matiz vem do nome pela função que dá o matiz das tags, com a luminosidade e
   o croma das tags de cada tema, e o texto usa a cor do fundo da tela. O `diario` não tem matiz: o fundo é o neutro do
   texto apagado (`--muted-foreground`), com a letra na cor do fundo da tela.
7. **Na linha da tarefa, o projeto é só a marca**, na ponta direita, na segunda linha (abaixo da duração, na tarefa
   de pessoa, com a prioridade à esquerda dela; ou abaixo do status, na de agente, com o símbolo do provedor à esquerda), igual para pessoa e agente,
   também quando é o `diario`. O nome não é escrito na linha: é a descrição da marca para o leitor de tela. No começo
   o projeto era uma linha própria (marca e nome) abaixo do título; em 2026-11-27 o dono do produto redesenhou a linha.
   Os detalhes da tarefa e do pedido mostram a marca e o nome, só para leitura.
8. **A pessoa escolhe e cria o projeto no formulário da tarefa.** `POST /api/projects`, com `{ name }`, cria um projeto
   (409 para nome repetido, sem distinguir maiúsculas nem espaços das pontas, e o `diario` conta mesmo antes de
   existir; 400 para nome vazio ou com mais de 60 caracteres). A criação e a edição de tarefa de pessoa aceitam
   `projectId`: na edição ausente não muda e `null` devolve a tarefa a `diario`, e trocar o projeto é uma edição comum,
   com `expectedRevision`, que destaca a ocorrência da série como qualquer outro campo. O projeto de uma série é um campo
   do modelo dela (`template.projectId`): o `projectId` do modelo vale antes das regras do pedido, e um modelo sem ele não
   muda o projeto da série (para voltar a `diario`, o modelo leva o id dele). A coluna `recurrences.project_id` guarda
   a resolução e as ocorrências novas nascem nela; as que já existem ficam onde estavam. A série recebe o projeto
   quando é criada, o da tarefa que a cria (o `diario` leva o id dele); depois disso nenhuma tela o troca, como
   também não troca o nome nem as etiquetas dela. Editar o projeto de uma ocorrência muda só a ocorrência, que se
   destaca da série, e o editor de regra da série não manda projeto. No formulário o campo
   "Projeto" mostra a marca e o nome, abre a escolha (`diario` primeiro, os outros por nome, busca pelo nome) e cria um
   projeto com o texto digitado, sem fechar a escolha quando o nome já existe.

## Alternativas rejeitadas

- Escolher a cor do projeto: a cor vem do nome até o dono do produto dizer outra coisa.
- Uma coluna `project` em texto livre na tarefa: sem tabela, não haveria como garantir o nome único nem o `diario`.
- Criar o `diario` de todos os usuários na migration: quem nunca teve tarefa ganha o seu na primeira necessidade.

## Consequências

- O projeto de uma tarefa de pessoa muda pelo formulário. O de uma tarefa de agente só passa a sair do `diario` quando o
  chat tiver onde escolher o projeto do pedido.
- O Android lê o cartão com o campo novo e o ignora; a linha do projeto fica registrada como pendente em
  `docs/mobile-parity.md`.
- O agente de consulta enxerga o projeto: a visão `tasks` dele tem a coluna `project` com o nome, só para tarefas de
  pessoa, como antes.
- As rotas que abrem pedido (chat, Hermes e modo modelo) aceitam `projectId` opcional; o chat ainda não o envia, porque
  escolher o projeto no chat está fora do escopo da spec 51.
