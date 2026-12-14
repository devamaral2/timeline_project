"use client";

import { ListChecks } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HumanTaskStatus, TaskCardDto } from "@repo/contracts";
import { dayKeyOf, zonedDayStart } from "@repo/timeline";
import { isAgentCard, type ListCard } from "@/lib/tasks/agent-card";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { TaskRow } from "@/components/tasks/task-row";
import { TaskStatusPicker } from "@/components/tasks/task-status-picker";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { ApiRequestError } from "@/lib/api/client-request";
import { listReferenceTasks, listTrackedTasks, updateTask } from "@/lib/api/tasks";
import { statusPatch } from "@/lib/tasks/task-read-model";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { taskFacetDefs } from "@/lib/tasks/task-facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useNow } from "@/lib/tasks/use-now";
import { useReadOnly } from "@/lib/session/read-only-store";
import { nestSubtasks, oneRowPerSeries, showsSeriesRule } from "@/lib/tasks/task-groups";
import { afterStatusChange, type TaskSwipeAction, taskSwipe } from "@/lib/tasks/task-swipe";
import { TASK_TABS, type TaskTabKey, tabsOf } from "@/lib/tasks/task-tabs";
import { useMotionRouter } from "@/components/shell/navigation-motion";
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

const EMPTY_TAB: Record<TaskTabKey, string> = {
  open: "Nenhuma tarefa em aberto",
  reserved: "Nenhuma tarefa reservada",
  done: "Nenhuma tarefa feita",
  cancel: "Nenhuma tarefa cancelada",
  reference: "Nenhuma tarefa sem status",
};

/** A tarefa de referência passa na busca quando o texto aparece no nome, na descrição ou numa tag (a rota delas não busca). */
function matchesQuery(card: TaskCardDto, query: string): boolean {
  const needle = query.toLocaleLowerCase("pt-BR");
  return [card.name, card.description, ...card.tags].some((text) => text.toLocaleLowerCase("pt-BR").includes(needle));
}

/**
 * A lista de tarefas (ADR 0047): só as tarefas de pessoa, uma aba por status (Em aberto, Reservadas, Feitas, Canceladas e Sem
 * status, com a contagem ao lado; abre em Em aberto), cada uma uma lista simples na ordem de `task-tabs.ts`. As com status vêm
 * de `GET /api/tasks/tracked`; as Sem status, de `GET /api/tasks/reference` (de hoje em diante). As conversas e as tarefas
 * agendadas dos agentes não são tarefa e não estão aqui: moram em Execuções, e o que o agente ainda faz está na gaveta de
 * execução do shell. Cada linha é a `TaskRow`, que desliza (`taskSwipe`): a linha que muda de status sai voando e fecha, e a
 * contagem das abas acompanha. A subtarefa com a principal na lista não vira linha: fica na gaveta embaixo da principal, e o
 * glifo dela abre a escolha dos cinco status. O texto buscado é parâmetro da consulta; as fichas (tipo, projeto, tag,
 * prioridade, quando e outros; o status são as abas) estreitam na tela a lista que a consulta devolveu
 * (`lib/tasks/task-facets.ts`). Os filtros moram no menu de opções da barra inferior (tocar na aba Tarefas já selecionada).
 */
export function TaskListScreen({ userId }: { userId: string }) {
  const now = useNow();
  const [cards, setCards] = useState<TaskCardDto[] | null>(null);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<TaskTabKey>("open");
  /** As tarefas com a gaveta das subtarefas fechada. Começam todas abertas. */
  const [closedSubtasks, setClosedSubtasks] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Sobe quando um gesto não gravou: as linhas se refazem e a que ficou fechada volta. */
  const [epoch, setEpoch] = useState(0);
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
   * Relê a lista com os filtros atuais: as com status e as Sem status (de hoje em diante, no fuso da timeline). Falha vira o
   * aviso de carregamento com "Tentar de novo". Releitura silenciosa (`quiet`, a de quem puxa a tela) troca os dados sem o
   * estado de carregando e, se falhar, mantém a lista que já está na tela. Devolve `false` só quando esta leitura falhou; a
   * que foi atropelada por uma mais nova não conta.
   */
  const refresh = useCallback(async (quiet = false): Promise<boolean> => {
    const request = ++latestRequest.current;
    try {
      const from = zonedDayStart(dayKeyOf(new Date())).toISOString();
      const [tracked, reference] = await Promise.all([listTrackedTasks({ q: query || undefined }), listReferenceTasks(from)]);
      if (request !== latestRequest.current) return true;
      const withStatus = new Set(tracked.map((card) => card.id));
      setCards([...tracked, ...reference.filter((card) => !withStatus.has(card.id) && (!query || matchesQuery(card, query)))]);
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
   * fecha a escolha. O gesto (`swiped`) já tirou a linha da vista: a tela antecipa o cartão no status novo, para a linha chegar
   * à aba certa e a contagem acompanhar, e, se a gravação falhar, relê a lista e refaz as linhas.
   */
  async function changeStatus(card: TaskCardDto, status: HumanTaskStatus | null, swiped = false) {
    setStatusCard(null);
    if ((!swiped && saving) || status === (card.status ?? null)) return;
    setSaving(true);
    setNotice(null);
    if (swiped) setCards((current) => current?.map((item) => (item.id === card.id ? afterStatusChange(item, status, new Date()) : item)) ?? null);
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
      setEpoch((current) => current + 1);
    } finally {
      setSaving(false);
    }
  }

  function swipe(card: ListCard, action: TaskSwipeAction) {
    if (!isAgentCard(card)) void changeStatus(card, action.status, true);
  }

  // Uma série aparece uma vez; a subtarefa com a principal na lista vai para a gaveta dela.
  const listed = useMemo(() => oneRowPerSeries(cards ?? []), [cards]);
  // As fichas estreitam o que a consulta devolveu. A subtarefa que passa sem a principal vira linha.
  const facetDefs = useMemo(() => taskFacetDefs(listed, now ?? undefined), [listed, now]);
  const rows = useMemo(() => filterByFacets(listed, facetDefs, selection), [listed, facetDefs, selection]);
  const tree = useMemo(() => nestSubtasks(rows), [rows]);
  const tabs = useMemo(() => tabsOf(tree.roots), [tree]);
  const toggleSubtasks = (taskId: string) => setClosedSubtasks((current) => toggleIn(current, taskId));
  const openCount = tabs.open.length;
  const empty = TASK_TABS.every((entry) => tabs[entry.key].length === 0);
  const currentTab = TASK_TABS.find((entry) => entry.key === tab) ?? TASK_TABS[0];

  // O menu da barra inferior: as fichas e a busca. Com ficha escolhida, o título diz quantas tarefas passaram.
  usePublishSectionMenu("tasks", {
    count: !cards || !now ? undefined : facetsOn ? rows.length : openCount,
    total: cards && now && facetsOn ? listed.length : undefined,
    facets: sectionFacets(facetViews(listed, facetDefs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    search: { label: "Buscar nas tarefas", value: typed, onChange: setTyped },
    filtered: activeFilters > 0,
    onClear: clearFilters,
  });

  /** Setas e Home/End andam entre as abas, como numa lista de abas. */
  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = TASK_TABS.findIndex((entry) => entry.key === tab);
    const target = event.key === "Home" ? 0 : event.key === "End" ? TASK_TABS.length - 1 : (index + step + TASK_TABS.length) % TASK_TABS.length;
    setTab(TASK_TABS[target].key);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
  }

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
            <div className={styles.tabs} role="tablist" aria-label="Status das tarefas" onKeyDown={onTabKeyDown}>
              {TASK_TABS.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  role="tab"
                  id={`tarefas-aba-${entry.key}`}
                  aria-selected={entry.key === tab}
                  aria-controls="tarefas-painel"
                  tabIndex={entry.key === tab ? 0 : -1}
                  className={styles.tab}
                  onClick={() => setTab(entry.key)}
                >
                  {entry.name}
                  <span className={styles.tabCount}>{tabs[entry.key].length}</span>
                </button>
              ))}
            </div>
            <div id="tarefas-painel" role="tabpanel" aria-labelledby={`tarefas-aba-${tab}`} className={styles.panel}>
              {tabs[tab].length === 0 ? (
                <p className={styles.quiet}>{EMPTY_TAB[currentTab.key]}</p>
              ) : (
                <ul className={styles.list}>
                  {tabs[tab].map((card) => {
                    const subtasks = tree.subtasksOf(card.id);
                    return (
                      <TaskRow
                        key={`${card.id}:${epoch}`}
                        card={card}
                        userId={userId}
                        now={now}
                        ruleInPlaceOfTime={showsSeriesRule(card)}
                        swipe={readOnly ? undefined : taskSwipe(card, "list")}
                        onSwipe={swipe}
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
              )}
            </div>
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
