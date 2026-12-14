# Threads minimalistas: quatro situações, deslizar na lista, rotina só se cancela

Segue o PR #373 (spec #364), numa branch empilhada sobre ela: `feat/threads-minimalistas`.
O alvo visual é o canvas "Threads · lista e detalhe minimalistas":
https://claude.ai/artifact/3rYTpyFfzo3ti8Ph7Bd1aX (telas Lista de threads, Gestos na lista, Detalhe da
thread, Escolha da situação, Detalhe da rotina, Cancelar a rotina). Decisões do dono em 2026-12-13.

## Situações

- São só quatro, nesta ordem na lista: **Aguardando revisão**, **Reservadas**, **Rotinas**, **Finalizadas**.
  Não há "Sem marcação" nem o grupo "Recentes". "Reservados" passa a se chamar "Reservadas" (threads guardadas para
  ver depois).
- Toda thread nova nasce em `awaiting_review` (conversa, sessão local, execução avulsa). A thread antiga com
  `situation = NULL` é lida como `awaiting_review` (sem migration de dados). `PUT /api/threads/:id/situation` não
  aceita mais `null`; o filtro `situation=none` sai.
- Tarefa agendada:
  - recorrente → thread em **Rotinas** (`routines`), como hoje;
  - de uma vez só (`schedule.mode = "once"`) → thread em **Reservadas** (`reserved`) até disparar. Quando dispara e
    termina, vira thread comum em **Aguardando revisão**.
- A thread de agendamento (rotina ou de uma vez, enquanto não disparou) **não muda de situação**: o servidor recusa a
  troca. A única saída é **Cancelar rotina** no detalhe: o agendamento deixa de disparar e a thread vai para
  **Finalizadas**; as execuções feitas continuam nela.

## Lista de threads

- Linha de duas linhas, sem ícone na frente (o grupo já diz a situação) e sem o balão de conversa.
  - Primeira linha: título (reticências) e, na ponta direita, o **status com nome e ícone** (o nome à esquerda do
    ícone, o ícone colado na borda). "Aguardando resposta" todo na cor de atenção; "Concluída" com nome cinza e ícone
    de sucesso; a de uma vez ainda não disparada mostra "Agendada" com relógio apagado.
  - Segunda linha: **projeto, depois a data**. Sem contagem de execuções.
- Grupos sem fundo colorido: só o título do grupo e o fio.
- O ícone de agendadas sai do topo; a **lista** de agendadas (`execucoes/agendadas`) sai. Criar (`nova`) e editar
  (`[id]/editar`) continuam: criar entra por um item no topo da lista de threads, editar pelo detalhe da rotina.

## Deslizar (só na lista; o menu do detalhe continua sendo o caminho sem gesto)

- Para a **direita**: Finalizar. Em Finalizadas: volta para Aguardando revisão.
- Para a **esquerda**: Reservar. Em Reservadas: volta para Aguardando revisão.
- Rotinas e agendadas de uma vez não deslizam.
- Animação (tela "Gestos na lista"): enquanto a linha é arrastada, o símbolo da ação cresce atrás dela, do lado de onde
  ela sai (Finalizar: caixa de arquivo, cor de sucesso; Reservar: marcador, cor da marca; voltar para revisão: olho).
  Ao passar do limite, o símbolo dá um pulo, sai da tela junto com a linha, a linha fecha a altura e entra no grupo de
  destino. Abaixo do limite, a linha volta ao lugar. Tempos dos tokens de `packages/theme/src/motion.ts`, nunca
  milissegundos soltos.
- Falha do servidor: a linha volta e aparece o aviso de sempre (`SITUATION_FAILURE`).

## Detalhe da thread

- Abaixo do título, numa linha: o seletor de situação **sem borda** (ícone, nome, chevron; alinhado à margem do
  título) e, na ponta direita, um **ícone de seta ↗** para a conversa (não o balão, não texto).
- O menu do seletor oferece Aguardando revisão, Reservadas, Finalizadas.
- A pergunta do agente continua no bloco com borda ("Aguardando resposta", a pergunta, "Responder").
- Informações: Status, Projeto, Atividade. **Sem "Tipo"**: a thread não tem tipo, só as execuções.
- Execuções: duas linhas. Primeira: ícone do status, `#n` e o pedido. Segunda: hora, duração e o **tipo da execução
  com ícone e nome** (`run-kinds.ts`). Na ponta direita do card, centrada nas duas linhas, a **seta ↗** para a conversa
  (cor de atenção quando a execução espera resposta). Sem "Responder ↗" nem "Na conversa ↗" em texto.

## Detalhe da rotina (e da agendada de uma vez)

- No lugar do seletor, a marca fixa "Rotina" (ícone de repetir, sem borda, não clicável) e a seta ↗ à direita.
- Informações: Status, Agenda, Próximo disparo, Agente, Projeto.
- Execuções como no detalhe da thread.
- Botão **Cancelar rotina**: contorno, vermelho, centrado na tela, afastado das execuções. Abre a confirmação
  "Cancelar a rotina?" / "Ela não dispara mais e vai para Finalizadas. As execuções feitas continuam na thread." com
  "Cancelar rotina" (vermelho, preenchido) e "Manter rotina" (só texto).
- Editar a rotina entra por aqui.

## Paridade

Toda mudança visível do web vai igual para `apps/mobile` (Compose), com linha em `docs/mobile-parity.md`.
O ADR 0045 e o termo Situação do `CONTEXT.md` mudam junto.
