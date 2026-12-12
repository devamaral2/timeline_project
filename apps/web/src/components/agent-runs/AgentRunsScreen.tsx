"use client";

import { type AgentRunDto, type ProjectDto, isFinishedAgentRun } from "@repo/contracts";
import { Bot } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ProjectMark } from "@/components/projects/project-line";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { agentRunFacetDefs } from "@/lib/agent-runs/run-list";
import { createAgentRun, listAgentRuns } from "@/lib/api/agent-runs";
import { newIdempotencyKey, ApiRequestError } from "@/lib/api/client-request";
import { listProjects } from "@/lib/api/projects";
import { facetSelectionCount, facetViews, filterByFacets, type FacetSelection, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { whenLabel } from "@/lib/notes/notes-model";
import { useNow } from "@/lib/tasks/use-now";
import { useOpenAgentRefresh } from "@/lib/tasks/use-open-agent-refresh";
import styles from "./agent-runs.module.css";
import { RunStatus } from "./RunStatus";

/** De quanto em quanto tempo a lista relê enquanto alguma execução anda. */
const REFRESH_MS = 3000;
const LOAD_FAILURE = "Não foi possível carregar as execuções.";

type Notice = { tone: "ok"; runId: string } | { tone: "error"; text: string };

/**
 * As execuções de agente do usuário, da mais nova para a mais antiga, numa tela só delas (nada de tarefas nem de agenda).
 * No topo, o formulário que abre uma execução nova, ligada ou não a um projeto; a confirmação vem na hora, com a
 * execução na fila. Enquanto alguma anda, a lista se relê sozinha. O filtro por projeto (e por status) mora no menu da
 * barra inferior, como nas outras listas. Acompanhar ao vivo é no detalhe de cada execução.
 */
export function AgentRunsScreen({ userId }: { userId: string }) {
  const now = useNow();
  const [runs, setRuns] = useState<AgentRunDto[] | null>(null);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [failed, setFailed] = useState(false);
  const [selection, setSelection] = useState<FacetSelection>({});
  const [prompt, setPrompt] = useState("");
  const [projectId, setProjectId] = useState("");
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Uma chave por tentativa de formulário: repetir o envio (rede que caiu) devolve a mesma execução, não outra.
  const keyRef = useRef(newIdempotencyKey());

  const load = useCallback(async () => {
    const found = await listAgentRuns();
    setRuns(found);
    setFailed(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    load().catch(() => {
      if (!cancelled) setFailed(true);
    });
    // Os projetos só alimentam o nome das fichas e o seletor: sem eles a lista segue, com o id no lugar do nome.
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

  async function start(event: FormEvent) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text || starting) return;
    setStarting(true);
    setNotice(null);
    try {
      const created = await createAgentRun({ prompt: text, ...(projectId ? { projectId } : {}) }, { idempotencyKey: keyRef.current });
      keyRef.current = newIdempotencyKey();
      setPrompt("");
      setRuns((current) => [created, ...(current ?? []).filter((run) => run.id !== created.id)]);
      setNotice({ tone: "ok", runId: created.id });
    } catch (error) {
      setNotice({ tone: "error", text: startFailure(error) });
    } finally {
      setStarting(false);
    }
  }

  const defs = agentRunFacetDefs(projects);
  const shown = runs ? filterByFacets(runs, defs, selection) : null;
  const filtered = facetSelectionCount(selection) > 0;
  usePublishSectionMenu("runs", {
    count: shown?.length,
    total: runs && filtered ? runs.length : undefined,
    facets: sectionFacets(facetViews(runs ?? [], defs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    filtered,
    onClear: () => setSelection({}),
  });

  const projectOf = (run: AgentRunDto) => (run.projectId ? projects.find((project) => project.id === run.projectId) : undefined);

  return (
    <main id="conteudo" className={page.frame}>
      <section className={page.lead} aria-label="Resumo das execuções">
        <div className={styles.headRow}>
          <h1 className={page.eyebrow}>{shown ? `${shown.length} ${shown.length === 1 ? "execução" : "execuções"}` : "Execuções"}</h1>
        </div>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Execuções de agente">
        <form className={styles.starter} aria-label="Nova execução" onSubmit={(event) => void start(event)}>
          <label className={styles.field}>
            O que o agente deve fazer
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={20000} />
          </label>
          <label className={styles.field}>
            Projeto (opcional)
            <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              <option value="">Sem projeto</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </label>
          <button type="submit" className={styles.start} disabled={starting || prompt.trim() === ""}>
            {starting ? "Iniciando…" : "Iniciar execução"}
          </button>
          {notice?.tone === "ok" ? (
            <p role="status" className={styles.notice}>
              Execução criada: na fila.<Link href={`/${userId}/execucoes/${notice.runId}`}>Acompanhar</Link>
            </p>
          ) : notice ? (
            <p role="alert" className={styles.notice} data-tone="error">{notice.text}</p>
          ) : null}
        </form>

        {failed && !runs ? (
          <p role="alert" className={styles.message}>{LOAD_FAILURE}<button type="button" className={styles.retry} onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}>Tentar de novo</button></p>
        ) : !shown ? (
          <ListSkeleton label="Carregando execuções…" />
        ) : shown.length === 0 ? (
          <div className={styles.empty}>
            <Bot aria-hidden />
            <h2 className={styles.emptyTitle}>{filtered ? "Nenhuma execução encontrada" : "Nenhuma execução ainda"}</h2>
            <p className={styles.emptyText}>{filtered ? "Nada combina com os filtros escolhidos." : "Peça algo ao agente acima e acompanhe o que ele faz."}</p>
            {filtered ? <button type="button" className={styles.retry} onClick={() => setSelection({})}>Limpar filtros</button> : null}
          </div>
        ) : (
          <ul className={styles.runs} aria-label="Lista de execuções">
            {shown.map((run) => {
              const project = projectOf(run);
              return (
                <li key={run.id} className={styles.run}>
                  <Link href={`/${userId}/execucoes/${run.id}`} className={styles.runTitle}>{run.prompt}</Link>
                  <span className={styles.runMeta}>
                    <RunStatus status={run.status} />
                    {project ? <ProjectMark project={project} labelled /> : null}
                    <span className={styles.when}>{now ? whenLabel(run.createdAt, now) : ""}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

function startFailure(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.kind === "not_found") return "Esse projeto não existe mais. Escolha outro.";
    if (error.kind === "unavailable") return "O serviço de agentes está fora do ar. Tente de novo em instantes.";
    if (error.kind === "invalid_input") return "O pedido não foi aceito. Confira o texto e tente de novo.";
  }
  return "Não foi possível iniciar a execução. Tente de novo.";
}
