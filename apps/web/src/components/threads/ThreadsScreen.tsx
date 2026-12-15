"use client";

import type { ProjectDto, ThreadDto } from "@repo/contracts";
import { Archive, Bookmark, Bot, CalendarPlus, MessageSquarePlus, Repeat } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import agentRuns from "@/components/agent-runs/agent-runs.module.css";
import parts from "@/components/agent-runs/run-parts.module.css";
import { BackLink, DetailFrame, DetailNav } from "@/components/detail/detail-parts";
import { requestHubOpen } from "@/components/hub/hub-open";
import { OpenMark } from "@/components/tasks/open-mark";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { type StatusTabColor, type StatusTabTone, StatusPager } from "@/components/ui/status-tabs";
import tabStyles from "@/components/ui/status-tabs.module.css";
import { facetViews, toggleFacet } from "@/lib/filters/facets";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { listProjects } from "@/lib/api/projects";
import { listThreads, setThreadSituation } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { placeLeaving, showLeaving, useSwipeLeaving } from "@/lib/swipe/swipe-leaving";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { activeThreads, filterThreads, groupThreads, isFilteringThreads, isThreadRunning, NO_THREAD_FILTER, SITUATION_FAILURE, type SwipeAction, type SwipeKind, THREAD_GROUP_TITLES, THREAD_GROUPS, type ThreadFilter, type ThreadGroupId, threadFacetDefs } from "@/lib/threads/thread-groups";
import { ThreadRow } from "./ThreadRow";
import { ThreadsInProgress } from "./ThreadsInProgress";
import styles from "./threads.module.css";

/** De quanto em quanto tempo a lista relê enquanto alguma thread anda. */
const REFRESH_MS = 3000;
const PAGE_SIZE = 100;
const LOAD_FAILURE = "Não foi possível carregar as execuções.";

/** O glifo de cada aba, na cor do texto dela. */
const TAB_ICONS: Record<ThreadGroupId, ReactNode> = {
  awaiting_review: <OpenMark />,
  reserved: <Bookmark strokeWidth={1.75} />,
  routines: <Repeat strokeWidth={1.75} />,
  finished: <Archive strokeWidth={1.75} />,
};

/** A cor do status de cada aba: a que o glifo toma quando ela está aberta. */
const TAB_COLORS: Record<ThreadGroupId, StatusTabColor> = { awaiting_review: "foreground", reserved: "warning", routines: "routine", finished: "success" };

/** A cor que a aba de destino toma enquanto a linha chega: a da ação do gesto. */
const LANDING_TONE: Record<SwipeKind, StatusTabTone> = { finish: "success", reserve: "warning", review: "muted" };

/** A primeira página relida vale sobre o que já havia; o que veio de páginas mais antigas continua depois dela. */
function mergeFirstPage(previous: readonly ThreadDto[] | null, first: readonly ThreadDto[]): ThreadDto[] {
  if (!previous) return [...first];
  const ids = new Set(first.map((thread) => thread.id));
  return [...first, ...previous.filter((thread) => !ids.has(thread.id))];
}

/**
 * A tela de Execuções: a lista de threads (ADR 0045). Cada thread é um fio com as execuções dela e mostra o status da última.
 * As situações são só quatro e viram uma faixa de abas (spec "Deslizar com paradas"): Aguardando revisão (a que abre),
 * Reservadas, Rotinas e Finalizadas, cada uma com o glifo e a contagem, uma aberta por vez. No topo, só a barra de navegação e,
 * havendo thread ativa, a faixa Em andamento. A pessoa troca a situação deslizando a linha (gravada ao soltar; a linha fecha no
 * lugar e só então sai da aba; desfeita com um aviso se o servidor recusa); o caminho sem gesto é o menu da situação no detalhe.
 * Enquanto alguma thread anda, a lista se relê sozinha.
 */
export function ThreadsScreen({ userId }: { userId: string }) {
  const now = useNow();
  const [threads, setThreads] = useState<ThreadDto[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<ThreadFilter>(NO_THREAD_FILTER);
  /** A aba aberta. A tela entra em Aguardando revisão e não lembra a escolha entre visitas. */
  const [tab, setTab] = useState<ThreadGroupId>("awaiting_review");
  const [notice, setNotice] = useState<string | null>(null);
  /** As linhas de saída depois de um gesto: ficam onde estavam até a animação terminar. */
  const { leaving, hold, reveal, drop } = useSwipeLeaving<ThreadDto>();
  /** A aba para onde uma linha está indo, e a cor da ação. */
  const [landing, setLanding] = useState<{ key: ThreadGroupId; tone: StatusTabTone } | null>(null);
  /** Sobe quando um gesto não gravou: as linhas se refazem e a que saía volta ao lugar. */
  const [epoch, setEpoch] = useState(0);

  const load = useCallback(async () => {
    const found = await listThreads({ limit: PAGE_SIZE });
    setThreads((previous) => mergeFirstPage(previous, found.items));
    setNextCursor((previous) => (previous === null || found.nextCursor === null ? found.nextCursor : previous));
    setFailed(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    load().catch(() => {
      if (!cancelled) setFailed(true);
    });
    // Os projetos só dão o nome às linhas e ao filtro: sem eles a lista segue.
    listProjects().then(
      (found) => !cancelled && setProjects(found),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  usePullRefresh(load);
  const anyRunning = Boolean(threads?.some(isThreadRunning));
  useOpenAgentRefresh(anyRunning, load, REFRESH_MS);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const more = await listThreads({ limit: PAGE_SIZE, cursor: nextCursor });
      setThreads((previous) => {
        const ids = new Set((previous ?? []).map((thread) => thread.id));
        return [...(previous ?? []), ...more.items.filter((thread) => !ids.has(thread.id))];
      });
      setNextCursor(more.nextCursor);
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const setSituation = (id: string, situation: ThreadDto["situation"]) => setThreads((current) => current?.map((item) => (item.id === id ? { ...item, situation } : item)) ?? current);

  // Ao soltar numa parada a gravacao parte, e a linha fica guardada como era, para nao mudar de aba no meio da animacao. Se o
  // servidor recusa, a linha volta ao que era e a tela avisa.
  async function swipe(thread: ThreadDto, action: SwipeAction) {
    const before = thread.situation;
    setNotice(null);
    hold(thread);
    try {
      const saved = await setThreadSituation(thread.id, action.situation);
      setSituation(thread.id, saved.situation);
    } catch {
      setSituation(thread.id, before);
      drop(thread.id);
      setLanding(null);
      setEpoch((current) => current + 1);
      setNotice(SITUATION_FAILURE);
    }
  }

  // A linha passou a mostrar a situacao nova: as abas contam e a de destino toma a cor da acao.
  function swipeChanged(thread: ThreadDto, action: SwipeAction) {
    reveal(thread.id);
    setSituation(thread.id, action.situation);
    setLanding({ key: action.situation, tone: LANDING_TONE[action.kind] });
  }

  // A linha terminou de sair: daqui em diante ela mora na aba da situacao nova.
  function swipeLeft(thread: ThreadDto) {
    drop(thread.id);
    setLanding(null);
  }

  const filtering = isFilteringThreads(filter);
  // A linha de saida mostra e conta a situacao de antes ate fechar de volta, ainda que a gravacao ja tenha voltado: a tela
  // segue a animacao, nao a rede. Dai em diante as contagens seguem a situacao nova, com a linha ainda onde estava.
  const current = useMemo(() => (threads ? showLeaving(threads, leaving) : null), [threads, leaving]);
  const shown = useMemo(() => (current ? filterThreads(current, filter, projects) : null), [current, filter, projects]);
  const counts = shown ? groupThreads(shown) : null;
  const groups = useMemo(() => (threads ? groupThreads(filterThreads(placeLeaving(threads, leaving), filter, projects)) : null), [threads, leaving, filter, projects]);
  const latest = useMemo(() => new Map((current ?? []).map((thread) => [thread.id, thread])), [current]);
  const inProgress = useMemo(() => activeThreads(threads ?? []), [threads]);
  const projectOf = (thread: ThreadDto) => projects.find((project) => project.id === thread.projectId);

  // A gaveta de filtros da barra inferior (a mesma de Tarefas, Agenda e Artefatos): a busca por titulo e as fichas de projeto.
  // As fichas contam as threads que a busca deixa; o titulo diz quantas passaram ("1 de 5"). A faixa Em andamento nao entra
  // na conta: ela le sempre todas as threads.
  const searched = useMemo(() => (threads ? filterThreads(threads, { ...filter, selection: {} }, projects) : []), [threads, filter, projects]);
  usePublishSectionMenu("threads", {
    count: threads ? (filtering && shown ? shown.length : threads.length) : undefined,
    total: threads && filtering ? threads.length : undefined,
    facets: sectionFacets(facetViews(searched, threadFacetDefs(projects), filter.selection), (facetId, value) => setFilter((current) => ({ ...current, selection: toggleFacet(current.selection, facetId, value) }))),
    search: { label: "Buscar nas execuções", value: filter.query, onChange: (query) => setFilter((current) => ({ ...current, query })) },
    filtered: filtering,
    onClear: () => setFilter(NO_THREAD_FILTER),
  });

  // So a barra de navegacao: o cabecalho grande (resumo, titulo, Nova conversa e busca) saiu da lista.
  const lead = (
    <DetailNav label="Navegação das execuções" back={<BackLink href={`/${userId}`} label="Voltar à agenda" />} title="Execuções">
      <div className={styles.navActions}>
        <Link href={`/${userId}/execucoes/agendadas/nova`} className={styles.navAction} aria-label="Nova tarefa agendada" title="Nova tarefa agendada">
          <CalendarPlus aria-hidden />
        </Link>
        {/* Abre o mesmo chat do robo da barra inferior, numa conversa nova. */}
        <button type="button" className={styles.navAction} aria-label="Nova conversa" title="Nova conversa" onClick={() => requestHubOpen({ fresh: true })}>
          <MessageSquarePlus aria-hidden />
        </button>
      </div>
    </DetailNav>
  );

  return (
    <DetailFrame keepsBar leadLabel="Topo das execuções" bodyLabel="Threads de agente" lead={lead}>
      <div className={agentRuns.body}>
        {failed && !threads ? (
          <p role="alert" className={agentRuns.message}>{LOAD_FAILURE}<button type="button" className={agentRuns.retry} onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}>Tentar de novo</button></p>
        ) : !shown || !groups || !counts ? (
          <ListSkeleton label="Carregando execuções…" />
        ) : shown.length === 0 ? (
          <>
          {/* A faixa Em andamento nao obedece ao filtro: o que anda aparece mesmo quando nada combina. */}
          <ThreadsInProgress threads={inProgress} userId={userId} />
          <div className={agentRuns.empty}>
            <Bot aria-hidden />
            <h2 className={agentRuns.emptyTitle}>{filtering ? "Nenhuma thread encontrada" : "Nenhuma execução ainda"}</h2>
            <p className={agentRuns.emptyText}>{filtering ? "Nada combina com a busca ou o projeto escolhido." : "Peça algo ao assistente e acompanhe o que ele faz."}</p>
            {filtering ? (
              <button type="button" className={agentRuns.retry} onClick={() => setFilter(NO_THREAD_FILTER)}>Limpar filtros</button>
            ) : (
              <Link href={`/${userId}/assistente`} className={agentRuns.retry}>Abrir o assistente</Link>
            )}
          </div>
          </>
        ) : (
          <>
            {failed ? <p role="alert" className={agentRuns.message}>{LOAD_FAILURE}</p> : null}
            {notice ? <p role="alert" className={agentRuns.message}>{notice}</p> : null}
            <ThreadsInProgress threads={inProgress} userId={userId} />
            <StatusPager
              label="Threads por situação"
              idPrefix="threads"
              tabs={THREAD_GROUPS.map((group) => ({ key: group, name: THREAD_GROUP_TITLES[group], icon: TAB_ICONS[group], count: counts[group].length, color: TAB_COLORS[group] }))}
              value={tab}
              onChange={setTab}
              landing={landing}
              renderPanel={(key) =>
                groups[key].length === 0 ? (
                  <p className={tabStyles.empty}>Nenhuma thread aqui.</p>
                ) : (
                  <ul className={parts.drawerList} aria-label={`Threads: ${THREAD_GROUP_TITLES[key]}`}>
                    {groups[key].map((placed) => {
                      // A linha fica onde a thread de antes do gesto a poe, mas mostra a thread como ela e agora.
                      const thread = latest.get(placed.id) ?? placed;
                      return <ThreadRow key={`${thread.id}:${epoch}`} thread={thread} userId={userId} project={projectOf(thread)} now={now} onSwipe={(row, action) => void swipe(row, action)} onSwipeChange={swipeChanged} onSwipeLeave={swipeLeft} />;
                    })}
                  </ul>
                )
              }
            />
            {nextCursor ? <button type="button" className={styles.loadMore} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Carregando…" : "Carregar mais"}</button> : null}
          </>
        )}
      </div>
    </DetailFrame>
  );
}
