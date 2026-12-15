"use client";

import type { TaskCardDto } from "@repo/contracts";
import { motionMs } from "@repo/theme";
import {
  dayKeyRange, dayNumber, formatTime, isSameMonth, longDate, monthGridOf,
  monthLabel, shiftDayKey, shiftMonthKey, weekday, weekOf, zonedDayEnd, zonedDayStart,
} from "@repo/timeline";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { requestHubOpen } from "@/components/hub/hub-open";
import { WeekStrip } from "@/components/tasks/WeekStrip";
import page from "@/components/ui/page.module.css";
import { ApiRequestError } from "@/lib/api/client-request";
import { listAgenda, updateTask } from "@/lib/api/tasks";
import { briefDate } from "@/lib/dates/day-labels";
import { type FacetSelection, facetSelectionCount, facetViews, passesFacets, toggleFacet } from "@/lib/filters/facets";
import { slideIn } from "@/lib/motion/enter";
import { reflow } from "@/lib/motion/view-transition";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useReadOnly } from "@/lib/session/read-only-store";
import { useSessionState } from "@/lib/session/use-session";
import { useRowRetries } from "@/lib/swipe/swipe-leaving";
import { plainText } from "@/lib/tasks/agenda-search";
import { taskFacetDefs } from "@/lib/tasks/task-facets";
import { statusPatch } from "@/lib/tasks/task-read-model";
import { type TaskSwipeAction, withStatus } from "@/lib/tasks/task-swipe";
import { useNow } from "@/lib/tasks/use-now";
import styles from "./agenda.module.css";
import { agendaHeading, agendaTasksByDay } from "./agenda-data";
import { AgendaDay } from "./agenda-day";
import { useDaySwipe } from "./agenda-day-swipe";
import { EXAMPLE_NOW, EXAMPLE_TODAY, type ExampleTask, type ExampleTrackedTask, exampleTasksOn } from "./agenda-examples";
import { agendaRefreshEvent } from "./agenda-refresh";
import { type AgendaScrollBoundary, agendaScrollBoundaryFromAttempt } from "./agenda-scroll-boundary";
import { placesOf, putBack } from "./agenda-swipe-restore";
import { type SelectedTask, TrackedTaskDialog } from "./task-controls";

type ViewMode = "list" | "day";

/** Onde a escolha "mostrar o tempo livre" fica guardada, por navegador. */
const FREE_TIME_STORAGE_KEY = "braid-agenda-free-time";

/** Aviso quando a troca de status de uma tarefa não é gravada. A revisão velha recarrega a agenda. */
const STALE_STATUS_MESSAGE = "Esta tarefa mudou em outro lugar. Carregamos a versão atual; confira e tente de novo.";
const FAILED_STATUS_MESSAGE = "Não foi possível trocar o status. Tente novamente.";

/** Quanto a linha recém-chegada fica marcada, o tempo do banho escorrer. */
const FRESH_MS = motionMs(2000);

/** Dias carregados a cada vez que a rolagem infinita chega a uma borda. */
const INFINITE_STEP_DAYS = 7;
/** Teto de dias para cada lado, para a lista não crescer sem fim. */
const INFINITE_MAX_DAYS = 364;

/** "Setembro" no ano corrente; "Setembro de 2027" quando se navega para outro ano. */
/** Reescreve as tarefas de cada dia: `change` devolve o que fica no lugar de cada uma (nada, ela mesma ou outra). */
function mapDayTasks(byDay: Record<string, ExampleTask[]>, change: (task: ExampleTask) => ExampleTask[]): Record<string, ExampleTask[]> {
  const next: Record<string, ExampleTask[]> = {};
  for (const [dayKey, tasks] of Object.entries(byDay)) next[dayKey] = tasks.flatMap(change);
  return next;
}

/** A linha do gesto: a tarefa e o dia em que ela aparece. */
const gestureKey = (cardId: string, dayKey: string) => `${cardId}@${dayKey}`;

function monthName(dayKey: string, todayKey: string) {
  return dayKey.slice(0, 4) === todayKey.slice(0, 4) ? monthLabel(dayKey).replace(/ de \d{4}$/, "") : monthLabel(dayKey);
}

export function AgendaScreen({ userId, todayKey = EXAMPLE_TODAY }: { userId?: string; todayKey?: string }) {
  const { user, ready } = useSessionState();
  const realNow = useNow();
  const [clockStartedAt] = useState(Date.now);
  // A prévia usa a data ilustrativa; os segundos avançam com o relógio compartilhado.
  const now = userId
    ? (realNow?.getTime() ?? Date.now())
    : EXAMPLE_NOW + (realNow ? Math.max(0, realNow.getTime() - clockStartedAt) : 0);
  const [trackings, setTrackings] = useState<Record<string, ExampleTrackedTask>>({});
  const [missedTasks, setMissedTasks] = useState<Record<string, boolean>>({});
  const [tasksByDay, setTasksByDay] = useState<Record<string, ExampleTask[]>>({});
  const [loadState, setLoadState] = useState<"idle" | "loading" | "failed">("idle");
  const [refreshVersion, setRefreshVersion] = useState(0);
  // O modo em uso filtra a agenda pelo executor; trocá-lo relê a janela.
  // A releitura silenciosa (a de quem puxa a tela) troca os dados sem voltar ao estado de carregando, para a tela não
  // piscar nem perder a rolagem.
  const silentReload = useRef(false);
  // Quem puxou a tela para recarregar espera aqui o fim da leitura que pediu.
  const pullDone = useRef<(() => void) | null>(null);
  const [selectedTask, setSelectedTask] = useState<SelectedTask | null>(null);
  // O aviso do último gesto que falhou, e o contador por tarefa que refaz só a linha que ficou fechada.
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const { keyOf: swipeKeyOf, retry: retrySwipe } = useRowRetries();
  /**
   * As gravações que partiram de um gesto e ainda esperam a linha terminar, por linha (a tarefa e o dia: a que passa da meia-noite
   * tem uma linha em cada dia, e cada gesto fica com o seu resultado, termine antes ou depois do outro): a falha ou `null`, e o
   * cartão de antes do gesto.
   */
  const swipeSaves = useRef(new Map<string, { saved: Promise<unknown>; before: TaskCardDto }>());
  // Os cartões com uma gravação de status no ar: um segundo gesto no mesmo cartão gravaria a partir do estado antecipado do
  // primeiro como se fosse o do servidor, e a recusa dos dois devolveria um status que ninguém aceitou. Os outros seguem livres.
  const writing = useRef(new Set<string>());
  const [mode, setMode] = useState<ViewMode>("day");
  const [showFreeTime, setShowFreeTime] = useState(false);
  // A janela livre leva ao chat para planejar: o visitante do link da agenda não a tem.
  const readOnly = useReadOnly();
  // A busca do menu da barra inferior: filtra pelo nome as tarefas já carregadas (a rota da agenda não tem texto).
  const [search, setSearch] = useState("");
  /** As fichas escolhidas na gaveta de filtros. */
  const [selection, setSelection] = useState<FacetSelection>({});
  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [navigation, setNavigation] = useState({ dayKey: todayKey });
  const [dayRange, setDayRange] = useState({ before: 0, after: 0 });
  const [monthOpen, setMonthOpen] = useState(false);
  const [browsingMonth, setBrowsingMonth] = useState(EXAMPLE_TODAY);
  const [freshIds, setFreshIds] = useState<ReadonlySet<string>>(() => new Set());
  // O que já está na tela, para a recarga saber o que é novo; e o último dia
  // escolhido, para o seguinte entrar pelo lado certo.
  const tasksRef = useRef(tasksByDay);
  tasksRef.current = tasksByDay;
  const shownDay = useRef(todayKey);
  const controlsRef = useRef<HTMLDivElement>(null);
  const daysRef = useRef<HTMLElement>(null);
  const touchY = useRef<number | null>(null);
  const scrollFrame = useRef(0);
  const lastExtendAt = useRef(0);
  const pageDays = mode === "day"
    ? weekOf(navigation.dayKey)
    : dayKeyRange(shiftDayKey(navigation.dayKey, -dayRange.before), dayRange.before + dayRange.after + 1);
  const rangeStart = pageDays[0] ?? todayKey;
  const rangeEnd = pageDays[pageDays.length - 1] ?? todayKey;

  // A chave do tempo livre é uma preferência do navegador; lê-se depois de montar.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(FREE_TIME_STORAGE_KEY) === "on") setShowFreeTime(true);
    } catch {}
  }, []);

  /**
   * O gesto numa linha (ADR 0047): grava o status com a revisão que a agenda leu. Feito e Em aberto ficam no dia (a linha volta
   * ao lugar e o glifo muda); Reservar e Cancelar a tiram da agenda (a reservada não tem data; a cancelada sai da consulta). A
   * tela antecipa o cartão para o glifo mudar e a linha que saiu fechar sem esperar a releitura. Revisão velha avisa e
   * recarrega; o recarregamento traz a linha nova.
   */
  /**
   * O gesto na agenda, nos três momentos do `SwipeRow`. Ao soltar, a gravação parte e fica guardada. Quando a linha passa a
   * mostrar o status novo, a tela antecipa o cartão (o glifo troca; a que vai sair ainda fica). Quando a linha termina, a que
   * sai do dia (Reservada, Cancelada) some, e só então a agenda relê: uma releitura antes cortaria a animação pela metade.
   */
  function swipeStatus(card: TaskCardDto, action: TaskSwipeAction, dayKey: string) {
    setStatusNote(null);
    if (card.actor !== "human" || action.status === card.status) return;
    if (writing.current.has(card.id)) {
      // A linha que o gesto abriu volta fechada; a gravação anterior continua e decide o status.
      retrySwipe(card.id);
      return;
    }
    writing.current.add(card.id);
    // A trava só sai quando a linha termina e a recusa já devolveu o cartão (`swipeLeft`): antes disso a linha de outro dia da
    // mesma tarefa guardaria o status antecipado como o de antes do gesto.
    const saved = updateTask(card.id, statusPatch(card, action.status, new Date())).then(() => null, (cause: unknown) => cause ?? new Error("falhou"));
    swipeSaves.current.set(gestureKey(card.id, dayKey), { saved, before: card });
  }

  // Durante a animação a linha só troca o status: as datas ficam até ela sair do dia (sem elas a linha deixaria a agenda, ou um
  // filtro de Quando, no meio do gesto).
  function swipeChanged(card: TaskCardDto, action: TaskSwipeAction, dayKey: string) {
    if (!swipeSaves.current.has(gestureKey(card.id, dayKey))) return;
    setTasksByDay((current) => mapDayTasks(current, (task) => (task.card?.id === card.id ? [{ ...task, card: withStatus(task.card, action.status, new Date()) }] : [task])));
  }

  async function swipeLeft(card: TaskCardDto, action: TaskSwipeAction, dayKey: string) {
    const key = gestureKey(card.id, dayKey);
    const gesture = swipeSaves.current.get(key);
    if (!gesture) return;
    swipeSaves.current.delete(key);
    try {
      await settleSwipe(card, action, gesture);
    } finally {
      writing.current.delete(card.id);
    }
  }

  async function settleSwipe(card: TaskCardDto, action: TaskSwipeAction, gesture: { saved: Promise<unknown>; before: TaskCardDto }) {
    // A que sai do dia some já; se a gravação falhar, ela volta ao lugar de onde saiu, com o cartão de antes do gesto.
    const removed = action.status === "reserved" || action.status === "cancel" ? placesOf(tasksRef.current, card.id) : [];
    if (removed.length > 0) setTasksByDay((current) => mapDayTasks(current, (task) => (task.card?.id === card.id ? [] : [task])));
    const cause = await gesture.saved;
    if (cause !== null) {
      // A releitura pode falhar também: a agenda não fica sem a tarefa nem com o status que não gravou.
      setTasksByDay((current) => putBack(current, gesture.before, removed));
      retrySwipe(card.id);
      setStatusNote(cause instanceof ApiRequestError && cause.kind === "stale_revision" ? STALE_STATUS_MESSAGE : FAILED_STATUS_MESSAGE);
    }
    window.dispatchEvent(new Event(agendaRefreshEvent));
  }

  function changeShowFreeTime(show: boolean) {
    // As linhas de tempo livre somem ou voltam e as outras deslizam para o lugar.
    reflow(daysRef.current, () => setShowFreeTime(show));
    try {
      window.localStorage.setItem(FREE_TIME_STORAGE_KEY, show ? "on" : "off");
    } catch {}
  }

  useEffect(() => {
    function refresh() {
      setRefreshVersion((version) => version + 1);
    }
    window.addEventListener(agendaRefreshEvent, refresh);
    return () => window.removeEventListener(agendaRefreshEvent, refresh);
  }, []);

  useEffect(() => {
    void refreshVersion;
    if (!userId || !user || !ready) return;
    let cancelled = false;
    // A releitura da tarefa de agente não mostra o carregando; uma falha nela mantém a agenda que já está na tela.
    const silent = silentReload.current;
    silentReload.current = false;
    // A leitura que um puxão pediu também é silenciosa, mas a falha dela aparece: a pessoa pediu para recarregar.
    const pulled = pullDone.current;
    pullDone.current = null;
    if (!silent) setLoadState("loading");

    async function loadTasks() {
      try {
        const from = zonedDayStart(rangeStart).toISOString();
        const to = zonedDayEnd(rangeEnd).toISOString();
        const loaded = await listAgenda({ from, to });

        if (cancelled) return;
        // Uma tarefa que veio da noite anterior tambem tem chave fora da janela; esse dia
        // so e completo quando a propria janela dele carrega.
        // Todo dia da janela ganha a sua chave, mesmo vazio: é ela que diz que o dia já chegou.
        const byDay = agendaTasksByDay(loaded);
        const next: Record<string, ExampleTask[]> = {};
        for (let dayKey = rangeStart; dayKey <= rangeEnd; dayKey = shiftDayKey(dayKey, 1)) next[dayKey] = byDay[dayKey] ?? [];
        // Numa recarga, a tarefa que não estava no dia é novo (o Hermes acabou de criar).
        const known = tasksRef.current;
        const fresh = Object.entries(next).flatMap(([dayKey, tasks]) => {
          const before = known[dayKey];
          if (!before) return [];
          const ids = new Set(before.map((task) => task.id));
          return tasks.flatMap((task) => task.id && !ids.has(task.id) ? [task.id] : []);
        });
        const apply = () => {
          setTasksByDay(current => ({ ...current, ...next }));
          setLoadState("idle");
          if (fresh.length > 0) setFreshIds(new Set(fresh));
        };
        if (fresh.length > 0) reflow(daysRef.current, apply);
        else apply();
      } catch {
        if (!cancelled && (!silent || pulled)) setLoadState("failed");
      } finally {
        pulled?.();
      }
    }

    void loadTasks();
    return () => {
      cancelled = true;
      pulled?.();
    };
  }, [rangeEnd, rangeStart, ready, refreshVersion, user, userId]);

  useEffect(() => {
    if (freshIds.size === 0) return;
    const timer = window.setTimeout(() => setFreshIds(new Set()), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [freshIds]);

  function selectDay(dayKey: string) {
    setSelectedDay(dayKey);
    setNavigation({ dayKey });
    setDayRange({ before: 0, after: mode === "list" ? INFINITE_STEP_DAYS : 0 });
    setMonthOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function changeMode(nextMode: ViewMode) {
    setMode(nextMode);
    selectDay(selectedDay);
    setDayRange({ before: 0, after: nextMode === "list" ? INFINITE_STEP_DAYS : 0 });
  }

  // Enquanto a sessão carrega o carrossel não existe; ao aparecer, ele precisa abrir no dia selecionado.
  const stripMounted = !userId || (ready && Boolean(user));

  // O deslizar troca de dia com as regras do seletor de status: a borda da tela e fora das linhas; o meio da linha e dela.
  const daySwipe = useDaySwipe({ days: daysRef, enabled: mode === "day" && stripMounted, onStep: (direction) => selectDay(shiftDayKey(selectedDay, direction)) });

  // Só escolhas explícitas reposicionam o carrossel; um swipe apenas atualiza a seleção.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `glided` é um ref estável do deslizar, lido só quando a navegação muda.
  useLayoutEffect(() => {
    void stripMounted;
    const strip = daysRef.current;
    if (mode !== "day" || !strip) return;
    // O deslizar dentro da semana ja levou a faixa ate o dia: aqui so se anota o dia mostrado.
    if (daySwipe.glided.current) {
      daySwipe.glided.current = false;
      shownDay.current = navigation.dayKey;
      return;
    }
    // Uma escolha de fora do deslizar (a semana, o mes) vale sobre um deslize em curso, que terminaria no dia de antes.
    daySwipe.stop();
    strip.scrollLeft = weekOf(navigation.dayKey).indexOf(navigation.dayKey) * strip.clientWidth;
    // O dia escolhido entra no sentido do tempo: o seguinte pela direita, o anterior pela esquerda.
    const previous = shownDay.current;
    shownDay.current = navigation.dayKey;
    if (previous !== navigation.dayKey) slideIn(strip.querySelector(`[data-agenda-day="${navigation.dayKey}"]`), navigation.dayKey > previous ? 1 : -1);
  }, [mode, navigation, stripMounted]);

  // No modo por dia, o carrossel tem a altura do dia visível, não a do dia mais longo da semana.
  // biome-ignore lint/correctness/useExhaustiveDependencies: as tarefas e a carga mudam a altura do dia: medem de novo.
  useEffect(() => {
    const strip = daysRef.current;
    if (mode !== "day" || !strip) return;
    const current = strip.querySelector<HTMLElement>(`[data-agenda-day="${selectedDay}"]`);
    if (!current) return;
    const fitHeight = () => { strip.style.height = `${current.offsetHeight}px`; };
    fitHeight();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitHeight);
    observer?.observe(current);
    return () => { observer?.disconnect(); strip.style.height = ""; };
  }, [mode, selectedDay, tasksByDay, loadState]);

  // No modo lista infinita, chegar à borda traz mais dias.
  useEffect(() => {
    if (mode !== "list") return;

    function extend(boundary: AgendaScrollBoundary) {
      const now = Date.now();
      if (loadState === "loading" || now - lastExtendAt.current < 400) return;
      lastExtendAt.current = now;
      setDayRange(({ before, after }) => boundary === "previous"
        ? { before: Math.min(before + INFINITE_STEP_DAYS, INFINITE_MAX_DAYS), after }
        : { before, after: Math.min(after + INFINITE_STEP_DAYS, INFINITE_MAX_DAYS) });
    }

    function revealBoundary(deltaY: number) {
      const boundary = agendaScrollBoundaryFromAttempt({
        deltaY,
        scrollY: window.scrollY,
        viewportHeight: window.innerHeight,
        documentHeight: document.documentElement.scrollHeight,
      });
      if (boundary) extend(boundary);
    }

    let lastScrollY = window.scrollY;
    function onScroll() {
      const { scrollY, innerHeight } = window;
      const goingUp = scrollY < lastScrollY;
      lastScrollY = scrollY;
      if (goingUp && scrollY < 240) extend("previous");
      else if (!goingUp && scrollY + innerHeight >= document.documentElement.scrollHeight - 600) extend("next");
    }

    function onWheel(event: WheelEvent) {
      revealBoundary(event.deltaY);
    }

    function onTouchStart(event: TouchEvent) {
      touchY.current = event.touches[0]?.clientY ?? null;
    }

    function onTouchMove(event: TouchEvent) {
      const currentY = event.touches[0]?.clientY;
      if (currentY === undefined || touchY.current === null) return;
      revealBoundary(touchY.current - currentY);
      touchY.current = currentY;
    }

    function onTouchEnd() {
      touchY.current = null;
    }

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [loadState, mode]);

  // O mês acompanha o dia que está sendo lido na lista contínua.
  useEffect(() => {
    if (mode !== "list") return;
    function syncVisibleDay() {
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = requestAnimationFrame(() => {
        // O calendário fica por cima da lista: o dia lido é o primeiro abaixo dele.
        const top = (controlsRef.current?.getBoundingClientRect().bottom ?? 0) + 12;
        const sections = daysRef.current?.querySelectorAll<HTMLElement>("[data-agenda-day]");
        const current = Array.from(sections ?? []).find((section) => section.getBoundingClientRect().bottom > top);
        if (current?.dataset.agendaDay) setSelectedDay(current.dataset.agendaDay);
      });
    }
    window.addEventListener("scroll", syncVisibleDay, { passive: true });
    return () => {
      window.removeEventListener("scroll", syncVisibleDay);
      cancelAnimationFrame(scrollFrame.current);
    };
  }, [mode]);

  // Puxar a tela para baixo relê a semana sem o estado de carregando. Em sequência não há o gesto: lá, puxar no
  // topo já traz os dias anteriores e relê a janela.
  usePullRefresh(() => new Promise<void>((resolve) => {
    pullDone.current?.();
    pullDone.current = resolve;
    silentReload.current = true;
    setRefreshVersion((version) => version + 1);
  }), Boolean(userId && user && ready) && mode === "day");

  // As fichas saem das tarefas já lidas (a janela em volta do dia à vista); cada tarefa conta uma vez.
  const loadedCards = useMemo(() => {
    const cards = new Map<string, TaskCardDto>();
    for (const tasks of Object.values(tasksByDay)) for (const task of tasks) if (task.card) cards.set(task.card.id, task.card);
    return [...cards.values()];
  }, [tasksByDay]);
  // As mesmas fileiras da lista de tarefas.
  const facetDefs = useMemo(() => taskFacetDefs(loadedCards, realNow ?? undefined), [loadedCards, realNow]);
  const facetsOn = facetSelectionCount(selection) > 0;

  // O menu da barra inferior (tocar na aba Agenda já selecionada): as fichas, a busca e, na engrenagem, o que antes
  // ficava no botão de opções do celular.
  usePublishSectionMenu("agenda", {
    facets: sectionFacets(facetViews(loadedCards, facetDefs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    search: { label: "Buscar na agenda", value: search, onChange: setSearch },
    settings: [
      { kind: "segment", label: "Visualização", options: [
        { label: "Por dia", selected: mode === "day", onPick: () => changeMode("day") },
        { label: "Em sequência", selected: mode === "list", onPick: () => changeMode("list") },
      ] },
      ...(readOnly ? [] : [{ kind: "switch" as const, label: "Tempo livre", on: showFreeTime, onToggle: () => changeShowFreeTime(!showFreeTime) }]),
    ],
    filtered: search.trim() !== "" || facetsOn,
    onClear: () => {
      setSearch("");
      setSelection({});
    },
  });
  const needle = plainText(search.trim());
  // O nome casa com a busca e o cartão passa nas fichas (sem escolha, só o tipo escondido por padrão fica de fora).
  // A tarefa da prévia não tem cartão: só a busca vale para ela.
  const matching = (tasks: ExampleTask[]) =>
    tasks.filter((task) =>
      (!needle || plainText(task.name).includes(needle)) &&
      (task.card === undefined ? !facetsOn : passesFacets(task.card, facetDefs, selection)));
  const narrowed = needle !== "" || facetsOn;

  if (userId && !ready) {
    return <main id="conteudo" className={page.frame}><p role="status" className={styles.status}>Carregando sua sessão…</p></main>;
  }
  if (userId && ready && !user) {
    return <main id="conteudo" className={page.frame}><p className={styles.status}>Entre na sua conta para ver sua agenda.</p></main>;
  }


  return (
    <main id="conteudo" className={page.frame}>
      <section className={`${page.lead} ${styles.lead}`} aria-label="O dia em foco">
        <div className={styles.dateRow}>
          <h1 className={page.eyebrow}>{agendaHeading(selectedDay)}</h1>
        </div>

        <div className={styles.calendar} ref={controlsRef}>
          {monthOpen ? (
            <section id="agenda-month-picker" className={styles.monthCard} aria-label="Escolher dia do mês">
              <div className={styles.monthHead}>
                <button type="button" className={styles.monthToggle} aria-expanded aria-controls="agenda-month-picker" onClick={() => setMonthOpen(false)}>
                  {monthLabel(browsingMonth).replace(" de ", " ")}<ChevronDown aria-hidden />
                </button>
                <div className={styles.monthNav}>
                  <button type="button" aria-label="Mês anterior" onClick={() => setBrowsingMonth((month) => shiftMonthKey(month, -1))}><ChevronLeft aria-hidden /></button>
                  <button type="button" aria-label="Próximo mês" onClick={() => setBrowsingMonth((month) => shiftMonthKey(month, 1))}><ChevronRight aria-hidden /></button>
                </div>
              </div>
              <div className={styles.monthWeekdays} aria-hidden>
                {weekOf(browsingMonth).map((dayKey) => <span key={dayKey}>{weekday(dayKey).slice(0, 3)}</span>)}
              </div>
              <ul className={styles.monthGrid}>
                {monthGridOf(browsingMonth).map((dayKey) => (
                  <li key={dayKey}>
                    <button type="button" aria-label={dayKey === todayKey ? `${longDate(dayKey)}, hoje` : longDate(dayKey)} aria-pressed={dayKey === selectedDay} aria-current={dayKey === todayKey ? "date" : undefined} data-outside={!isSameMonth(dayKey, browsingMonth)} onClick={() => selectDay(dayKey)}>{dayNumber(dayKey)}</button>
                  </li>
                ))}
              </ul>
              <div className={styles.monthFoot}>
                <button type="button" className={styles.todayPill} onClick={() => selectDay(todayKey)}>Hoje</button>
                <p>{briefDate(todayKey)}</p>
              </div>
            </section>
          ) : (
            <>
              <div className={styles.monthRow}>
                <button
                  type="button" className={styles.monthToggle} aria-expanded={false} aria-controls="agenda-month-picker"
                  onClick={() => { setBrowsingMonth(selectedDay); setMonthOpen(true); }}
                >{monthName(selectedDay, todayKey)}<ChevronDown aria-hidden /></button>
                {mode === "day" && selectedDay === todayKey ? (
                  <span className={styles.clockPill}>Agora · {formatTime(new Date(now).toISOString())}</span>
                ) : null}
              </div>
              {mode === "day" ? <WeekStrip selectedDayKey={selectedDay} todayKey={todayKey} onSelect={selectDay} /> : null}
            </>
          )}
        </div>
      </section>

      <section className={page.body} aria-label={`Tarefas de ${mode === "day" ? weekday(selectedDay).toLowerCase() : "todos os dias"}`}>
        <section
          ref={daysRef} className={mode === "list" ? styles.verticalDays : styles.horizontalDays}
          aria-label={mode === "list" ? "Agenda em lista contínua" : "Agenda com dias na horizontal"}
          tabIndex={mode === "day" ? 0 : undefined}
          onKeyDown={(event) => {
            if (mode !== "day" || event.target !== event.currentTarget) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              selectDay(shiftDayKey(selectedDay, event.key === "ArrowLeft" ? -1 : 1));
            }
          }}
          {...(mode === "day" ? daySwipe.handlers : {})}
          onScroll={(event) => {
            if (mode !== "day" || daySwipe.busy.current) return;
            const strip = event.currentTarget;
            if (strip.scrollTop !== 0) strip.scrollTop = 0;
            const dayKey = pageDays[Math.round(strip.scrollLeft / strip.clientWidth)];
            if (dayKey) setSelectedDay(dayKey);
          }}
        >
          {pageDays.map((dayKey) => <AgendaDay key={dayKey} dayKey={dayKey} now={now} trackings={trackings} missedTasks={missedTasks} onSelectTask={setSelectedTask} onPlanFreeWindow={(freeWindow) => requestHubOpen({ freeWindow })} onSwipe={swipeStatus} onSwipeChange={swipeChanged} onSwipeLeave={(card, action, dayKey) => void swipeLeft(card, action, dayKey)} swipeKeyOf={swipeKeyOf} tasks={userId ? matching(tasksByDay[dayKey] ?? []) : needle ? matching(exampleTasksOn(dayKey)) : undefined} userId={userId} todayKey={todayKey} hideWhenEmpty={mode === "list"} showHeading={mode === "list"} showFreeTime={showFreeTime && !narrowed && !readOnly} loading={Boolean(userId) && loadState === "loading" && !(dayKey in tasksByDay)} selected={mode === "day" && dayKey === selectedDay} freshIds={freshIds} />)}
        </section>
        {userId && loadState === "loading" ? <p role="status" className={styles.note}>Carregando sua agenda…</p> : null}
        {userId && loadState === "failed" ? <p role="alert" className={styles.note}>Não foi possível carregar a agenda. Tente novamente.</p> : null}
        {statusNote ? <p role="alert" className={styles.note}>{statusNote}</p> : null}
        {!userId ? <p className={styles.note}>Dados de exemplo · relógio ilustrativo às 09:35</p> : null}
      </section>
      <TrackedTaskDialog
        selected={selectedTask}
        tracking={selectedTask?.task.tracking ? trackings[selectedTask.task.tracking.id] ?? selectedTask.task.tracking : undefined}
        missed={selectedTask ? missedTasks[`${selectedTask.dayKey}:${selectedTask.task.id ?? selectedTask.task.name}`] ?? selectedTask.task.missed ?? false : false}
        onTrackingChange={(tracking) => setTrackings((current) => ({ ...current, [tracking.id]: tracking }))}
        onMissedChange={(missed) => { if (selectedTask) setMissedTasks((current) => ({ ...current, [`${selectedTask.dayKey}:${selectedTask.task.id ?? selectedTask.task.name}`]: missed })); }}
        onClose={() => setSelectedTask(null)}
      />
    </main>
  );
}
