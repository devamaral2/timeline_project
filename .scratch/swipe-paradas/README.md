# Deslizar com paradas: um gesto só em Tarefas, Agenda e Threads, abas no lugar das gavetas e glifos novos

Canvas: https://claude.ai/artifact/3rYTpyFfzo3ti8Ph7Bd1aX, fileira "Swipe e status · opção C (Paradas)"
(pranchas `SwipeCTarefas`, `SwipeCAgenda`, `SwipeCThreads`; rodam sozinhas e, em Play, aceitam o arrasto). Decisões do
dono em 2026-12-14. Branch sugerida: `feat/swipe-paradas`, empilhada sobre `feat/tarefas-status` (#375, que está sobre
#374). Esta spec troca o gesto, a forma de mostrar o status e os glifos que #374 e #375 fizeram; os códigos de status,
as regras do servidor e a migration 0021 não mudam.

## O que muda em uma linha

| Hoje (#374, #375) | Passa a ser |
|---|---|
| Gavetas empilhadas por status (Tarefas) e por situação (Threads) | Uma faixa de abas; uma aba aberta por vez |
| Gaveta "Sem status" na lista de Tarefas | Sai da lista: a tarefa Sem status só aparece na Agenda |
| Direita e soltar = Feito; direita e **segurar** 400 ms = escolher Feito ou Cancelar | Direita até a **primeira parada** = Feito; até a **segunda parada** = Cancelar |
| O símbolo cresce atrás da linha, pula, a linha sai voando e fecha | A linha corre num trilho com encaixes, fecha como gaveta já com o glifo novo e só então sai |
| Glifos de status dentro de um círculo | Círculo com ponto, marcador, visto e X soltos |

## Glifos (web `components/tasks/task-status-glyph.tsx`, Android `ui/tasks/TaskGlyphs.kt`)

Caixa de 24, sem moldura nem fundo. Valem em todo lugar onde o glifo aparece: linha da lista, linha da agenda, abas,
gaveta de subtarefas, detalhe e edição.

| Status | Glifo | Cor |
|---|---|---|
| Em aberto (`todo`) e, nas threads, Aguardando revisão | círculo de raio 9, traço 1.75, com um ponto cheio de raio 2.4 no centro | `--muted-foreground` |
| Reservada (tarefa e thread) | marcador solto (Lucide `Bookmark`), traço 1.75, sem círculo | `--warning` |
| Feito | visto solto (Lucide `Check`), traço 2, sem círculo | `--success` |
| Cancelada | X solto (Lucide `X`), traço 2, sem círculo | `--muted-foreground` na linha; `--destructive` na parada do gesto |
| Sem status | o ponto azul de hoje, sem mudança | `--routine` |

- Threads: Rotinas continua com o ícone de repetir e Finalizadas com a caixa de arquivo. O olho de "voltar para revisão"
  sai: Aguardando revisão é o círculo com ponto no gesto e no seletor do detalhe (`ThreadSituationChoice`).
- O status da última execução na ponta da linha da thread ("Concluída", "Aguardando resposta") não muda.

## Abas (Tarefas e Execuções)

No lugar das gavetas empilhadas das duas telas (`TASK_TABS` com `collapsedByDefault`, o `collapsed` da `ThreadsScreen`
e os equivalentes do Android).

- **Tarefas**: Em aberto, Reservadas, Feitas, Canceladas. **Execuções**: Aguardando revisão, Reservadas, Rotinas,
  Finalizadas. Nesta ordem.
- É a aba que o sistema já tem (`agent-runs` `PaneTabs`: fio embaixo da faixa e fio de 2 px sob a aba aberta), sem
  pílula e sem fundo. Cada aba: glifo de 18 e a contagem; **só a aba aberta escreve o nome**, entre o glifo e a
  contagem ("Em aberto 6"). Altura 44, largura mínima 44, 16 px entre abas, Figtree 14/500, texto em
  `--muted-foreground`; a aberta em `--foreground` com o fio de 2 px; a contagem em `--faint`.
- Uma aba aberta por vez; entra na primeira. A escolha não é lembrada entre visitas.
- A aba vazia continua na faixa, com 0; o painel mostra a linha de vazio que a tela já usa.
- A primeira linha da lista não tem fio em cima (o da faixa já faz esse papel).
- Filtros e busca estreitam a lista e as contagens acompanham. A ordem dentro de cada aba é a que a gaveta tinha.
- Quando uma linha muda de status, o glifo e a contagem da aba de destino ficam na cor da ação enquanto a linha fecha, e
  as duas contagens (origem e destino) mudam nesse momento.
- Acessibilidade: `tablist`, `tab` e `tabpanel`; a aba fechada anuncia nome e contagem ("Reservadas, 3"); setas trocam
  de aba.
- O que mais há nas telas fica: a gaveta de subtarefas embaixo da linha, o item de criar no topo de Execuções, a gaveta
  de execução acima da barra inferior.

## Sem status fora da lista de Tarefas

- `TaskTabKey` perde `reference`; a lista não chama mais `GET /api/tasks/reference`. A rota sai junto (rota, operação
  declarada, baseline da API, cliente web e `TasksApi.kt`): a lista era a única que a usava.
- A tarefa Sem status continua na Agenda, com o ponto azul e os gestos de hoje, e continua entre as escolhas do detalhe.

## O gesto com paradas (web `components/threads/SwipeRow.tsx`, Android `SwipeableRow` em `ThreadSwipeRow.kt`)

Um componente e uma animação para as três telas.

- **Paradas**: a primeira a 84 px, a segunda a 176 px. A segunda só existe à direita, nas tarefas que podem ser
  canceladas. Saem `SWIPE_THRESHOLD_PX` (96), `SWIPE_HOLD_MS`, `SWIPE_OPEN_PX`, o estado `open`, a prop `hold` e os botões
  de escolha; entra a segunda ação do lado direito (`toRightSecond`, ou o nome que couber).
- **Trilho**: a linha acompanha o dedo de ponta a ponta. A menos de 16 px de uma parada ela encaixa na parada (o ímã).
  14 px além da última parada do lado, anda só 0,28 do que o dedo andar. Do lado sem ação, cede até 28 px (0,22 do dedo)
  e volta.
- **Atrás da linha**, do lado de onde ela sai, cada parada é uma coluna (84 px a primeira, 92 px a segunda) com o glifo
  e o nome da ação embaixo (12/14, 500). A coluna começa apagada (`--faint`) e ganha opacidade com o avanço; **armada**,
  toma a cor da ação e o fio que a separa cresce de 16 para 26 px na mesma cor. Na borda da linha que avança, um puxador
  de 3 × 22 px (`--muted-foreground`, 80%) enquanto o dedo arrasta.
- **Soltar**: vale a parada em que a linha está (a segunda vence a primeira). Antes da primeira, a linha volta ao lugar.
- **Confirmação**, na ordem: (1) o glifo da parada pula; (2) 200 ms depois, o glifo de status da linha vira o novo, as
  abas contam e a linha fecha de volta ao lugar, como gaveta; (3) a linha descansa um instante já no estado novo (em
  Feito e Cancelar, o título apaga para `--muted-foreground` e ganha o risco); (4) a linha fecha a altura e sai da
  lista. Quando a tarefa fica onde está (Feito e Em aberto na Agenda), para em (2) e o título não ganha risco.
- A gravação parte ao soltar, sem esperar a animação; a falha segue como hoje: se o servidor recusar, a linha volta ao
  estado anterior e aparece o aviso de sempre.
- **Tempos**, só por tokens de `packages/theme/src/motion.ts` (`pnpm generate:motion`): `swipeSnap` 90 (novo: a linha
  alcança o dedo e o encaixe), `swipePop` 260 (era 300), `swipeConfirm` 200 (novo: do soltar à troca do glifo),
  `swipeRelease` 340 (era 240; a volta ao lugar e o fechar de gaveta, com um leve passar do ponto,
  `cubic-bezier(.3,1.2,.4,1)`), `swipeRest` 430 (novo: o descanso no estado novo), `swipeCollapse` 340 (era 320).
  `swipeFly` sai: a linha não voa mais. Do soltar ao fim da saída, cerca de 1,3 s; a gravação não espera a animação.
- **Movimento reduzido**: sem trilho animado nem fechar de altura; soltar numa parada troca o status na hora.
- Sessão somente leitura não desliza. O toque abre o detalhe; depois de um arrasto o clique é engolido, como hoje.
- Leitor de tela: as mesmas ações de hoje, agora três nas tarefas (Feito, Cancelar, Reservar), sem depender do gesto.

### O que cada parada faz

Tarefas (`lib/tasks/task-swipe.ts`, `TaskSwipeTargets.kt`: `hold` vira a segunda ação da direita):

| Onde | Direita, 1ª parada | Direita, 2ª parada | Esquerda |
|---|---|---|---|
| Em aberto | Feito | Cancelar | Reservar (perde a data) |
| Reservadas | Feito | Cancelar | Em aberto |
| Feitas, Canceladas | Em aberto | não há | não há |
| Agenda: Em aberto e Sem status | Feito (fica no dia) | Cancelar (sai) | Reservar (sai) |
| Agenda: Feito | Em aberto (fica no dia) | não há | não há |

Threads (`lib/threads/thread-groups.ts`):

| Onde | Direita | Esquerda |
|---|---|---|
| Aguardando revisão | Finalizar | Reservar |
| Reservadas | Finalizar | Aguardando revisão |
| Finalizadas | Aguardando revisão | não há |
| Rotinas e agendadas de uma vez | não desliza | não desliza |

Cores e glifos das paradas: Feito e Finalizar em `--success` (visto; caixa de arquivo nas threads), Reservar em
`--warning` (marcador), Cancelar em `--destructive` (X), voltar a Em aberto ou a Aguardando revisão em
`--muted-foreground` (círculo com ponto).

## Agenda

A tela fica como está: título do dia, linhas, coluna de horário. Sem abas, sem contagem. Muda só o gesto (acima) e o
glifo de status da linha (a família nova). A tarefa feita não ganha risco no título: a prancha da Agenda mostra um,
mas a agenda de hoje não tem e a decisão foi mantê-la igual.

## Android

Carregar `.agents/skills/kotlin-android/SKILL.md`. O mesmo em Compose:

- Paradas em dp (84, 176, ímã de 16). Saem `COMMIT_FRACTION` e `HoldChoiceButton`. Um arremesso rápido vale a primeira
  parada, nunca a segunda: Cancelar só parando nela.
- Um toque háptico ao chegar em cada parada.
- Abas em `TasksScreen` e na lista de threads; glifos em `TaskGlyphs.kt`; `Motion.kt` gerado pelos tokens.
- As fixtures que conferem o Android contra o web (`tabsOf`, alvos do gesto) acompanham e continuam falhando se
  divergirem.

## Testes

- Web: a função pura do trilho no lugar de `swipeOffset` (encaixe, resistência, parada armada), `SwipeRow.test`,
  `task-swipe.test`, o teste de `task-tabs`, `TaskListScreen.test`, `ThreadsScreen.test`, `agenda-day.test`,
  `route-coverage` sem a rota de referência.
- Android: `TaskSwipeTargetsTest`, `TaskListRulesTest`, as fixtures; `pnpm --filter @repo/mobile run test`.
- No navegador, largura de celular: as três telas, as quatro abas de cada lista, as duas paradas, a volta ao lugar,
  a falha do servidor e o movimento reduzido. No aparelho (A55): o mesmo, mais o háptico.

## Documentos

- ADR 0047, emenda: abas no lugar das gavetas, Sem status fora da lista, a segunda parada no lugar de segurar, os
  glifos. ADR 0045, emenda: abas e o glifo de Aguardando revisão.
- `CONTEXT.md`: Tarefa e Status de tarefa falam de gavetas e de cinco status na lista; passam a quatro abas.
- `docs/mobile-parity.md`: as linhas de status de tarefa e de threads.

## Fora do escopo

Os códigos de status e de situação, as regras do servidor (Reservada sem data, cancelada fora da agenda), a migration
0021, os detalhes de tarefa e de thread (fora o glifo), o desenho da linha e o layout da Agenda.

## Decisões fora das palavras do dono, confirmadas por ele em 2026-12-14

1. "Em andamento" foi lido como o status Em aberto.
2. Os glifos novos valem também na linha da Agenda e no detalhe, não só nas abas e no gesto.
3. Só a aba aberta escreve o nome; as outras mostram glifo e contagem.
4. A aba vazia continua na faixa, com 0; a aba aberta não é lembrada entre visitas.
5. A rota `GET /api/tasks/reference` é apagada, não só deixada de lado.
6. No Android, toque háptico nas paradas, e o arremesso rápido nunca cancela.
7. A gravação parte ao soltar (hoje parte quando a linha termina de fechar), porque a animação ficou mais longa.

Conferido: uma tarefa Sem status sem horário não existe. A entidade recusa (`task.entity.ts`, "A reference task requires
startedAt"), então toda tarefa Sem status tem um dia na Agenda e nenhuma fica sem tela ao sair da lista.
