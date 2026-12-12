"use client";

import { type AgentRunDto, type ProjectDto, isFinishedAgentRun } from "@repo/contracts";
import { Bot, CalendarClock, ChevronDown, MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { activeRuns, DRAWER_TITLES, filterRuns, finishedRuns, groupByDrawer, HISTORY_DRAWERS, historySummary } from "@/lib/agent-runs/history";
import { agentRunFacetDefs } from "@/lib/agent-runs/run-list";
import { hasSituation, useRunSituations } from "@/lib/agent-runs/run-situation";
import { listAgentRuns } from "@/lib/api/agent-runs";
import { listProjects } from "@/lib/api/projects";
import { facetSelectionCount, facetViews, filterByFacets, type FacetSelection, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import styles from "./agent-runs.module.css";
import parts from "./run-parts.module.css";
import { RunHistoryRow } from "./RunHistoryRow";
import { RunStrip } from "./RunStrip";

/** De quanto em quanto tempo a lista relê enquanto alguma execução anda. */
const REFRESH_MS = 3000;
const LOAD_FAILURE = "Não foi possível carregar as execuções.";

/**
 * O histórico de execuções do assistente. No topo, o que ainda anda (a faixa "Em andamento"); embaixo, o que terminou,
 * em três gavetas pela situação de revisão (Para revisão, Para depois, Revisadas), cada execução em duas linhas. A
 * busca e o filtro por status, projeto e tipo moram no menu da barra inferior, como nas outras listas. "Nova conversa"
 * abre o chat, que é onde uma execução nasce. Enquanto alguma anda, a lista se relê sozinha.
 */
export function AgentRunsScreen({ userId }: { userId: string }) {
  const now = useNow();
  const [runs, setRuns] = useState<AgentRunDto[] | null>(null);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<FacetSelection>({});
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ reviewed: true });
  const [situationFailed, setSituationFailed] = useState(false);

  const load = useCallback(async () => {
    const found = await listAgentRuns();
    setRuns(found);
    setFailed(false);
  }, []);
  // A escolha da situação vai ao servidor; aceita, a lista é relida e passa a trazer o que ele guardou.
  const situations = useRunSituations(load);

  useEffect(() => {
    let cancelled = false;
    load().catch(() => {
      if (!cancelled) setFailed(true);
    });
    // Os projetos só alimentam o nome das fichas e das linhas: sem eles a lista segue.
    listProjects().then(
      (found) => !cancelled && setProjects(found),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  usePullRefresh(load);
  const anyActive = Boolean(runs?.some((run) => !isFinishedAgentRun(run.status)));
  useOpenAgentRefresh(anyActive, load, REFRESH_MS);

  const defs = useMemo(() => agentRunFacetDefs(projects), [projects]);
  const filtered = facetSelectionCount(selection) > 0 || query.trim() !== "";
  const shown = useMemo(() => (runs ? filterRuns(filterByFacets(runs, defs, selection), { query, projectId: "", kind: "" }) : null), [runs, defs, selection, query]);

  usePublishSectionMenu("runs", {
    count: shown?.length,
    total: runs && filtered ? runs.length : undefined,
    facets: sectionFacets(facetViews(runs ?? [], defs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    search: { label: "Buscar por pedido ou falha", value: query, onChange: setQuery },
    filtered,
    onClear: () => {
      setSelection({});
      setQuery("");
    },
  });

  const projectOf = (run: AgentRunDto) => (run.projectId ? projects.find((project) => project.id === run.projectId) : undefined);
  const active = shown ? activeRuns(shown) : [];
  const done = shown ? finishedRuns(shown) : [];
  const groups = groupByDrawer(done, situations.situationOf);
  const allDone = runs ? groupByDrawer(finishedRuns(runs), situations.situationOf) : null;
  const summary = historySummary({ filtering: filtered, shown: shown?.length ?? 0, toReview: allDone?.to_review.length ?? 0, later: allDone?.bookmarked.length ?? 0 });

  return (
    <main id="conteudo" className={page.frame}>
      <section className={page.lead} aria-label="Resumo das execuções">
        <div className={styles.headRow}>
          <h1 className={page.eyebrow}>Execuções</h1>
          <Link href={`/${userId}/assistente`} className={styles.newChat}>
            <MessageSquarePlus aria-hidden />
            Nova conversa
          </Link>
        </div>
        {runs ? <p className={styles.summary} role="status">{summary}</p> : null}
        <Link href={`/${userId}/execucoes/agendadas`} className={styles.sideLink}>
          <CalendarClock aria-hidden />
          Tarefas agendadas
        </Link>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Execuções de agente">
        {failed && !runs ? (
          <p role="alert" className={styles.message}>{LOAD_FAILURE}<button type="button" className={styles.retry} onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}>Tentar de novo</button></p>
        ) : !shown ? (
          <ListSkeleton label="Carregando execuções…" />
        ) : shown.length === 0 ? (
          <div className={styles.empty}>
            <Bot aria-hidden />
            <h2 className={styles.emptyTitle}>{filtered ? "Nenhuma execução encontrada" : "Nenhuma execução ainda"}</h2>
            <p className={styles.emptyText}>{filtered ? "Nada combina com os filtros escolhidos." : "Peça algo ao assistente e acompanhe o que ele faz."}</p>
            {filtered ? (
              <button type="button" className={styles.retry} onClick={() => { setSelection({}); setQuery(""); }}>Limpar filtros</button>
            ) : (
              <Link href={`/${userId}/assistente`} className={styles.retry}>Abrir o assistente</Link>
            )}
          </div>
        ) : (
          <>
            {situationFailed ? <p role="alert" className={styles.message}>Não foi possível guardar a condição. Tente de novo.</p> : null}
            <RunStrip runs={active} userId={userId} />
            {HISTORY_DRAWERS.map((drawer) => {
              const list = groups[drawer];
              if (list.length === 0) return null;
              const closed = Boolean(collapsed[drawer]);
              return (
                <section key={drawer} className={parts.drawer} aria-label={DRAWER_TITLES[drawer]}>
                  <button type="button" className={parts.drawerToggle} aria-expanded={!closed} onClick={() => setCollapsed((current) => ({ ...current, [drawer]: !current[drawer] }))}>
                    <ChevronDown aria-hidden />
                    <span>{DRAWER_TITLES[drawer]}</span>
                    <span className={parts.drawerCount}>{list.length}</span>
                  </button>
                  {closed ? null : (
                    <ul className={parts.drawerList} aria-label={`Execuções: ${DRAWER_TITLES[drawer]}`}>
                      {list.map((run) => (
                        <RunHistoryRow
                          key={run.id}
                          run={run}
                          userId={userId}
                          project={projectOf(run)}
                          situation={hasSituation(run) ? situations.situationOf(run) : null}
                          reviewed={drawer === "reviewed"}
                          now={now}
                          onSituation={(next) => {
                            setSituationFailed(false);
                            void situations.set(run.id, next).then((saved) => setSituationFailed(!saved));
                            if (next !== "reviewed") setCollapsed((current) => ({ ...current, [next]: false }));
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </>
        )}
      </section>
    </main>
  );
}
