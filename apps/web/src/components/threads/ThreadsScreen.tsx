"use client";

import type { ProjectDto, SetThreadSituationInput, ThreadDto } from "@repo/contracts";
import { motion } from "@repo/theme";
import { Bot, CalendarPlus, ChevronDown, MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import agentRuns from "@/components/agent-runs/agent-runs.module.css";
import parts from "@/components/agent-runs/run-parts.module.css";
import { BackLink, DetailFrame, DetailNav } from "@/components/detail/detail-parts";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { facetViews, toggleFacet } from "@/lib/filters/facets";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { listProjects } from "@/lib/api/projects";
import { listThreads, setThreadSituation } from "@/lib/api/threads";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import { activeThreads, filterThreads, groupThreads, isFilteringThreads, isThreadRunning, NO_THREAD_FILTER, SITUATION_FAILURE, type SwipeAction, THREAD_GROUP_TITLES, THREAD_GROUPS, type ThreadFilter, threadFacetDefs } from "@/lib/threads/thread-groups";
import { ThreadRow } from "./ThreadRow";
import { ThreadsInProgress } from "./ThreadsInProgress";
import styles from "./threads.module.css";

/** De quanto em quanto tempo a lista relê enquanto alguma thread anda. */
const REFRESH_MS = 3000;
const PAGE_SIZE = 100;
const LOAD_FAILURE = "Não foi possível carregar as execuções.";

/** A primeira página relida vale sobre o que já havia; o que veio de páginas mais antigas continua depois dela. */
function mergeFirstPage(previous: readonly ThreadDto[] | null, first: readonly ThreadDto[]): ThreadDto[] {
  if (!previous) return [...first];
  const ids = new Set(first.map((thread) => thread.id));
  return [...first, ...previous.filter((thread) => !ids.has(thread.id))];
}

/**
 * A tela de Execuções: a lista de threads (ADR 0045). Cada thread é um fio com as execuções dela e mostra o status da última.
 * Os grupos são só quatro e seguem a situação da thread: Aguardando revisão (no topo), Reservadas, Rotinas e Finalizadas. No
 * topo, só a barra de navegação e, havendo thread ativa, a faixa Em andamento. A pessoa troca a situação deslizando a linha
 * (gravada na hora, desfeita com um aviso se o servidor recusa); o caminho sem gesto é o menu da situação no detalhe.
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
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ finished: true });
  const [notice, setNotice] = useState<string | null>(null);
  const [arrived, setArrived] = useState<string | null>(null);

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

  // A decisao vale na hora na linha (que muda de grupo); se o servidor a recusa, a linha volta ao que era e a tela avisa.
  async function chooseSituation(thread: ThreadDto, next: SetThreadSituationInput["situation"]) {
    const before = thread.situation;
    const setSituation = (situation: ThreadDto["situation"]) => setThreads((current) => current?.map((item) => (item.id === thread.id ? { ...item, situation } : item)) ?? current);
    setNotice(null);
    setArrived(thread.id);
    setSituation(next);
    try {
      const saved = await setThreadSituation(thread.id, next);
      setSituation(saved.situation);
    } catch {
      setSituation(before);
      setNotice(SITUATION_FAILURE);
    }
  }

  // A linha que acabou de chegar a um grupo entra abrindo a altura; depois do tempo da animacao ela volta a ser uma linha comum.
  useEffect(() => {
    if (arrived === null) return;
    const timer = setTimeout(() => setArrived(null), motion.swipeCollapse * 2);
    return () => clearTimeout(timer);
  }, [arrived]);

  const filtering = isFilteringThreads(filter);
  const shown = useMemo(() => (threads ? filterThreads(threads, filter, projects) : null), [threads, filter, projects]);
  const groups = shown ? groupThreads(shown) : null;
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
        <Link href={`/${userId}/assistente`} className={styles.navAction} aria-label="Nova conversa" title="Nova conversa">
          <MessageSquarePlus aria-hidden />
        </Link>
      </div>
    </DetailNav>
  );

  return (
    <DetailFrame keepsBar leadLabel="Topo das execuções" bodyLabel="Threads de agente" lead={lead}>
      <div className={agentRuns.body}>
        {failed && !threads ? (
          <p role="alert" className={agentRuns.message}>{LOAD_FAILURE}<button type="button" className={agentRuns.retry} onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}>Tentar de novo</button></p>
        ) : !shown || !groups ? (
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
            {THREAD_GROUPS.map((group) => {
              const list = groups[group];
              if (list.length === 0) return null;
              const closed = Boolean(collapsed[group]);
              return (
                <section key={group} className={`${parts.drawer} ${styles.group}`} aria-label={THREAD_GROUP_TITLES[group]}>
                  <button type="button" className={parts.drawerToggle} aria-expanded={!closed} onClick={() => setCollapsed((current) => ({ ...current, [group]: !current[group] }))}>
                    <ChevronDown aria-hidden />
                    <span>{THREAD_GROUP_TITLES[group]}</span>
                    <span className={parts.drawerCount}>{list.length}</span>
                  </button>
                  {closed ? null : (
                    <ul className={parts.drawerList} aria-label={`Threads: ${THREAD_GROUP_TITLES[group]}`}>
                      {list.map((thread) => <ThreadRow key={thread.id} thread={thread} userId={userId} project={projectOf(thread)} now={now} arrived={arrived === thread.id} onSwipe={(row, action: SwipeAction) => void chooseSituation(row, action.situation)} />)}
                    </ul>
                  )}
                </section>
              );
            })}
            {nextCursor ? <button type="button" className={styles.loadMore} disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Carregando…" : "Carregar mais"}</button> : null}
          </>
        )}
      </div>
    </DetailFrame>
  );
}
