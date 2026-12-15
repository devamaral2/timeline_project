"use client";

import type { HumanTaskStatus, TaskCardDto } from "@repo/contracts";
import { Bookmark, Check, ListChecks, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { useMotionRouter } from "@/components/shell/navigation-motion";
import { OpenMark } from "@/components/tasks/open-mark";
import { TaskRow } from "@/components/tasks/task-row";
import { TaskStatusPicker } from "@/components/tasks/task-status-picker";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { StatusPager, type StatusTabColor, type StatusTabTone } from "@/components/ui/status-tabs";
import tabStyles from "@/components/ui/status-tabs.module.css";
import { ApiRequestError } from "@/lib/api/client-request";
import { listTrackedTasks, updateTask } from "@/lib/api/tasks";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useReadOnly } from "@/lib/session/read-only-store";
import { placeLeaving, showLeaving, useRowRetries, useSwipeLeaving } from "@/lib/swipe/swipe-leaving";
import { isAgentCard, type ListCard } from "@/lib/tasks/agent-card";
import { taskFacetDefs } from "@/lib/tasks/task-facets";
import { nestSubtasks, oneRowPerSeries, showsSeriesRule } from "@/lib/tasks/task-groups";
import { statusPatch } from "@/lib/tasks/task-read-model";
import { afterStatusChange, type TaskSwipeAction, taskSwipe } from "@/lib/tasks/task-swipe";
import { TASK_TABS, type TaskTabKey, tabOf, tabsOf } from "@/lib/tasks/task-tabs";
import { useNow } from "@/lib/tasks/use-now";
import { SubtaskDrawer } from "./subtask-drawer";
import styles from "./tasks.module.css";

function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

const STALE_MESSAGE = "Esta tarefa mudou em outro lugar. Carregamos a lista atual; confira e tente de novo.";
const FAILURE_MESSAGE = "Não foi possível trocar o status. Tente novamente.";
const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar as tarefas. Tente novamente.";
/** Espera depois da última tecla antes de consultar a API pelo texto. Igual à aba Notas. */
const SEARCH_DEBOUNCE_MS = 250;

/** O glifo de cada aba, na cor do texto dela: o do status, sem a cor do status (ela só aparece quando uma linha chega). */
const TAB_ICONS: Record<TaskTabKey, ReactNode> = {
  open: <OpenMark />,
  reserved: <Bookmark strokeWidth={1.75} />,
  done: <Check strokeWidth={2} />,
  cancel: <X strokeWidth={2} />,
};

/** A cor do status de cada aba: a que o glifo toma quando ela está aberta. */
const TAB_COLORS: Record<TaskTabKey, StatusTabColor> = { open: "foreground", reserved: "warning", done: "success", cancel: "destructive" };

/** A cor que a aba de destino toma enquanto a linha chega: a da ação do gesto. */
const LANDING_TONE: Record<TaskSwipeAction["kind"], StatusTabTone> = { done: "success", reserveTask: "warning", cancel: "destructive", reopen: "muted" };

/**
 * A lista de tarefas (ADR 0047, spec "Deslizar com paradas"): só as tarefas de pessoa com status, numa faixa de abas por status
 * (Em aberto, Reservadas, Feitas e Canceladas, cada uma com o glifo e a contagem; uma aberta por vez, e a tela entra em Em
 * aberto). A tarefa Sem status não aparece aqui: mora na agenda. As tarefas vêm de `GET /api/tasks/tracked`. As conversas e as
 * tarefas agendadas dos agentes não são tarefa e não estão aqui: moram em Execuções, e o que o agente ainda faz está na gaveta
 * de execução acima da barra inferior. O status muda pelos gestos da linha (`taskSwipe`, `SwipeRow`) e pelo detalhe: a linha
 * que mudou fecha no lugar, já com o glifo novo, e só então sai da aba, enquanto a contagem das abas acompanha. A subtarefa com
 * a principal na lista não vira linha: fica na gaveta embaixo da principal, e o glifo dela abre a escolha de status. As fichas
 * da gaveta de filtros (tipo, projeto, tag, prioridade, quando e outros; o status são as abas) estreitam na tela a lista que a
 * consulta devolveu (`filterByFacets`), e a busca vai na consulta.
 */
export function TaskListScreen({ userId }: { userId: string }) {
  const now = useNow();
  const [cards, setCards] = useState<TaskCardDto[] | null>(null);
  const [error, setError] = useState(false);
  /** A aba aberta. A tela entra em Em aberto e não lembra a escolha entre visitas. */
  const [tab, setTab] = useState<TaskTabKey>("open");
  /** As linhas de saída depois de um gesto: ficam onde estavam até a animação terminar. */
  const { leaving, hold, reveal, drop } = useSwipeLeaving<TaskCardDto>();
  /** A aba para onde uma linha está indo, e a cor da ação. */
  const [landing, setLanding] = useState<{ key: TaskTabKey; tone: StatusTabTone } | null>(null);
  /** As tarefas com a gaveta das subtarefas fechada. Começam todas abertas. */
  const [closedSubtasks, setClosedSubtasks] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Conta, por tarefa, os gestos que não gravaram: só a linha que falhou se refaz e volta ao lugar. */
  const { keyOf, retry: retryRow } = useRowRetries();
  /** A tarefa cujo glifo foi tocado: a escolha de status fica aberta para ela. */
  const [statusCard, setStatusCard] = useState<TaskCardDto | null>(null);
  const [statusAnchor, setStatusAnchor] = useState<HTMLElement | null>(null);
  /** As fichas escolhidas na gaveta de filtros. */
  const [selection, setSelection] = useState<FacetSelection>({});
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  /** Só a resposta da consulta mais recente entra na tela: filtro trocado no meio não deixa lista velha. */
  const latestRequest = useRef(0);
  const router = useMotionRouter();
  const readOnly = useReadOnly();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const facetsOn = facetSelectionCount(selection) > 0;
  const activeFilters = facetSelectionCount(selection) + (query ? 1 : 0);

  /**
   * Relê a lista com os filtros atuais: as tarefas com status. Falha vira o
   * aviso de carregamento com "Tentar de novo". Releitura silenciosa (`quiet`, a de quem puxa a tela) troca os dados sem o
   * estado de carregando e, se falhar, mantém a lista que já está na tela. Devolve `false` só quando esta leitura falhou; a
   * que foi atropelada por uma mais nova não conta.
   */
  const refresh = useCallback(async (quiet = false): Promise<boolean> => {
    const request = ++latestRequest.current;
    try {
      const tracked = await listTrackedTasks({ q: query || undefined });
      if (request !== latestRequest.current) return true;
      setCards(tracked);
      setError(false);
      return true;
    } catch {
      if (request !== latestRequest.current) return true;
      if (!quiet) setError(true);
      return false;
    }
  }, [query]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Puxar a tela para baixo relê a lista em silêncio; se a leitura falhar, a lista fica e o aviso diz.
  usePullRefresh(async () => {
    setNotice(null);
    if (!(await refresh(true))) setNotice(REFRESH_FAILURE_MESSAGE);
  });

  const retry = useCallback(() => {
    setError(false);
    setCards(null);
    void refresh();
  }, [refresh]);

  function clearFilters() {
    setSelection({});
    setTyped("");
    setQuery("");
  }

  /** O glifo de uma subtarefa abre a escolha de status. */
  function openStatusPicker(card: ListCard, anchor: HTMLElement) {
    if (saving || isAgentCard(card)) return;
    setStatusAnchor(anchor);
    setStatusCard(card);
  }

  /**
   * Grava o status escolhido com a revisão lida; revisão velha relê a lista e avisa. Escolher o status que a tarefa já tem só
   * fecha a escolha. No gesto (`swiped`) a gravação parte ao soltar e a linha segue a animação dela (`swipeChanged`,
   * `swipeLeft`); se a gravação falhar, a tela relê a lista e refaz as linhas, e a que saía volta ao lugar.
   */
  async function changeStatus(card: TaskCardDto, status: HumanTaskStatus | null, swiped = false) {
    setStatusCard(null);
    if ((!swiped && saving) || status === (card.status ?? null)) return;
    setSaving(true);
    setNotice(null);
    try {
      await updateTask(card.id, statusPatch(card, status, new Date()));
      window.dispatchEvent(new Event(agendaRefreshEvent));
      await refresh();
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.kind === "stale_revision") {
        await refresh();
        setNotice(STALE_MESSAGE);
      } else {
        setNotice(FAILURE_MESSAGE);
        if (swiped) await refresh();
      }
      if (swiped) {
        drop(card.id);
        setLanding(null);
      }
      retryRow(card.id);
    } finally {
      setSaving(false);
    }
  }

  /** Ao soltar numa parada: a gravação parte, e a linha fica guardada como era, para não mudar de aba no meio da animação. */
  function swipe(card: ListCard, action: TaskSwipeAction) {
    if (isAgentCard(card)) return;
    hold(card);
    void changeStatus(card, action.status, true);
  }

  /** A linha passou a mostrar o status novo: a tela antecipa o cartão, as abas contam e a de destino toma a cor da ação. */
  function swipeChanged(card: ListCard, action: TaskSwipeAction) {
    if (isAgentCard(card)) return;
    reveal(card.id);
    // Só antecipa sobre o cartão que o gesto viu: se a releitura já trouxe uma revisão mais nova (a gravação voltou, ou outra
    // pessoa editou no meio), ela é a verdade e fica.
    setCards((current) => current?.map((item) => (item.id === card.id && item.revision === card.revision ? afterStatusChange(item, action.status, new Date()) : item)) ?? null);
    const key = tabOf({ status: action.status });
    if (key) setLanding({ key, tone: LANDING_TONE[action.kind] });
  }

  /** A linha terminou de sair: daqui em diante ela mora na aba do status novo. */
  function swipeLeft(card: ListCard) {
    drop(card.id);
    setLanding(null);
  }

  // Uma série aparece uma vez; a subtarefa com a principal na lista vai para a gaveta dela.
  const listed = useMemo(() => oneRowPerSeries(cards ?? []), [cards]);
  // As fichas estreitam o que a consulta devolveu. A subtarefa que passa sem a principal vira linha.
  const facetDefs = useMemo(() => taskFacetDefs(listed, now ?? undefined), [listed, now]);
  // A linha de saída mostra e conta o status de antes até fechar de volta, ainda que a gravação já tenha voltado: a tela
  // segue a animação, não a rede. Daí em diante as contagens seguem o status novo, com a linha ainda onde estava.
  const current = useMemo(() => showLeaving(listed, leaving), [listed, leaving]);
  const rows = useMemo(() => filterByFacets(current, facetDefs, selection), [current, facetDefs, selection]);
  const counts = useMemo(() => tabsOf(nestSubtasks(rows).roots), [rows]);
  const placed = useMemo(() => filterByFacets(placeLeaving(listed, leaving), facetDefs, selection), [listed, leaving, facetDefs, selection]);
  const tree = useMemo(() => nestSubtasks(placed), [placed]);
  const tabs = useMemo(() => tabsOf(tree.roots), [tree]);
  const latest = useMemo(() => new Map(current.map((card) => [card.id, card])), [current]);
  const toggleSubtasks = (taskId: string) => setClosedSubtasks((current) => toggleIn(current, taskId));
  const openCount = counts.open.length;
  const empty = TASK_TABS.every((entry) => tabs[entry.key].length === 0);

  // O menu da barra inferior: as fichas e a busca. Com ficha escolhida, o título diz quantas tarefas passaram.
  usePublishSectionMenu("tasks", {
    count: !cards || !now ? undefined : facetsOn ? rows.length : openCount,
    total: cards && now && facetsOn ? listed.length : undefined,
    facets: sectionFacets(facetViews(listed, facetDefs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    search: { label: "Buscar nas tarefas", value: typed, onChange: setTyped },
    filtered: activeFilters > 0,
    onClear: clearFilters,
  });

  return (
    <main id="conteudo" className={page.frame}>
      <section className={`${page.lead} ${styles.lead}`} aria-label="Resumo das tarefas">
        <div className={styles.headRow}>
          <h1 className={page.eyebrow}>Tarefas</h1>
        </div>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Lista de tarefas">
        {notice && !error ? <p role="alert" className={styles.message}>{notice}</p> : null}
        {error ? (
          <p role="alert" className={styles.message}>Não foi possível carregar as tarefas.<button type="button" className={styles.retry} onClick={retry}>Tentar de novo</button></p>
        ) : !cards || !now ? (
          <ListSkeleton label="Carregando tarefas…" />
        ) : empty && activeFilters > 0 ? (
          <div className={styles.empty}>
            <ListChecks aria-hidden />
            <h2 className={styles.emptyTitle}>Nenhuma tarefa passou no filtro</h2>
            <p className={styles.emptyText}>Nada combina com os filtros escolhidos.</p>
            <button type="button" className={styles.emptyAction} onClick={clearFilters}>Limpar filtros</button>
          </div>
        ) : empty ? (
          <div className={styles.empty}>
            <ListChecks aria-hidden />
            <h2 className={styles.emptyTitle}>Nenhuma tarefa por aqui</h2>
            {readOnly ? null : (
              <>
                <p className={styles.emptyText}>Crie a primeira tarefa para começar a organizar o seu dia.</p>
                <button type="button" className={styles.emptyAction} onClick={() => router.push(`/${userId}/tarefas/nova`)}>Nova tarefa</button>
              </>
            )}
          </div>
        ) : (
          <>
            <StatusPager
              label="Tarefas por status"
              idPrefix="tarefas"
              tabs={TASK_TABS.map((entry) => ({ key: entry.key, name: entry.name, icon: TAB_ICONS[entry.key], count: counts[entry.key].length, color: TAB_COLORS[entry.key] }))}
              value={tab}
              onChange={setTab}
              landing={landing}
              renderPanel={(key) =>
                tabs[key].length === 0 ? (
                  <p className={tabStyles.empty}>Nenhuma tarefa aqui.</p>
                ) : (
                  <ul className={styles.list}>
                    {tabs[key].map((placedCard) => {
                      // A linha fica onde o cartão de antes do gesto a põe, mas mostra o cartão como ele é agora.
                      const card = latest.get(placedCard.id) ?? placedCard;
                      const subtasks = tree.subtasksOf(card.id);
                      return (
                        <TaskRow
                          key={keyOf(card.id)}
                          card={card}
                          userId={userId}
                          now={now}
                          ruleInPlaceOfTime={showsSeriesRule(card)}
                          swipe={readOnly ? undefined : taskSwipe(placedCard, "list")}
                          onSwipe={swipe}
                          onSwipeChange={swipeChanged}
                          onSwipeLeave={swipeLeft}
                        >
                          {subtasks.length > 0 ? (
                            <SubtaskDrawer
                              parent={card}
                              tree={tree}
                              userId={userId}
                              now={now}
                              closedIds={closedSubtasks}
                              onToggle={toggleSubtasks}
                              onStatusClick={openStatusPicker}
                            />
                          ) : null}
                        </TaskRow>
                      );
                    })}
                  </ul>
                )
              }
            />
          </>
        )}
      </section>
      {statusCard ? (
        <TaskStatusPicker
          card={statusCard}
          anchor={statusAnchor}
          onPick={(status) => void changeStatus(statusCard, status)}
          onClose={() => setStatusCard(null)}
        />
      ) : null}
    </main>
  );
}
