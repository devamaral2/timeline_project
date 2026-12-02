"use client";

import type { ArtifactDto } from "@repo/contracts";
import { FileText, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import page from "@/components/ui/page.module.css";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { type ArtifactFilters, listArtifacts } from "@/lib/api/artifacts";
import { artifactBucketsOf } from "@/lib/artifacts/artifact-buckets";
import { artifactFacetDefs } from "@/lib/artifacts/artifact-facets";
import { ARTIFACT_TYPE_ORDER, artifactActor, artifactTypeName } from "@/lib/artifacts/artifact-model";
import { useViewMode } from "@/lib/tasks/view-mode";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { ArtifactRow } from "./ArtifactRow";
import { ArtifactTypeCapsule } from "./ArtifactTypeCapsule";
import styles from "./notes.module.css";

/** Espera depois da última tecla antes de consultar a API pelo texto. */
const SEARCH_DEBOUNCE_MS = 250;
const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar os artefatos. Tente novamente.";

/**
 * Os artefatos do usuário, em uma lista só, por recência (Hoje, Ontem, Esta
 * semana, Anteriores) e, dentro de cada uma, do mais recente para o mais antigo.
 * O texto buscado é parâmetro da consulta à API; de quem é o artefato, o tipo e
 * as demais fichas estreitam na tela o que a consulta devolveu. A busca e as
 * cápsulas de tipo ficam na própria tela; as outras fichas, no menu da barra.
 */
export function NotesScreen({ userId }: { userId: string }) {
  const [artifacts, setArtifacts] = useState<ArtifactDto[] | null>(null);
  const [facets, setFacets] = useState<ArtifactDto[] | null>(null);
  const [error, setError] = useState(false);
  /** O aviso de uma recarga pedida pelo puxão que falhou: a lista fica na tela. */
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Quem puxou a tela para recarregar espera aqui o fim da leitura que pediu.
  const pullDone = useRef<(() => void) | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  /** As fichas escolhidas na gaveta de filtros. */
  const [selection, setSelection] = useState<FacetSelection>({});
  const viewMode = useViewMode();

  useEffect(() => {
    const refresh = () => setReloadKey((key) => key + 1);
    window.addEventListener(agendaRefreshEvent, refresh);
    return () => window.removeEventListener(agendaRefreshEvent, refresh);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadKey força o refetch.
  useEffect(() => {
    let cancelled = false;
    const filters: ArtifactFilters = { q: search || undefined };
    const unfiltered = !search;
    // A leitura que um puxão pediu não mexe no que está na tela antes de voltar; se falhar, só avisa.
    const pulled = pullDone.current;
    pullDone.current = null;
    if (!pulled) setError(false);
    void listArtifacts(filters)
      .then((data) => {
        if (cancelled) return;
        setArtifacts(data);
        setError(false);
        setNotice(null);
        if (unfiltered) setFacets(data);
      })
      .catch(() => {
        if (cancelled) return;
        if (pulled) setNotice(REFRESH_FAILURE_MESSAGE);
        else setError(true);
      })
      .finally(() => pulled?.());
    return () => {
      cancelled = true;
      pulled?.();
    };
  }, [search, reloadKey]);

  // Puxar a tela para baixo relê a lista com os filtros atuais, sem voltar ao esqueleto.
  usePullRefresh(() => new Promise<void>((resolve) => {
    pullDone.current?.();
    pullDone.current = resolve;
    setReloadKey((key) => key + 1);
  }));

  const retry = useCallback(() => {
    setArtifacts(null);
    setReloadKey((key) => key + 1);
  }, []);

  const facetsOn = facetSelectionCount(selection) > 0;
  const activeFilters = facetSelectionCount(selection) + (search ? 1 : 0);
  const hasArtifacts = (facets?.length ?? 0) > 0;

  function clearFilters() {
    setQuery("");
    setSearch("");
    setSelection({});
  }

  function pickType(type: string) {
    setSelection((current) => ({ ...current, type: current.type?.includes(type) && current.type.length === 1 ? [] : [type] }));
  }

  // O menu da barra inferior: as fichas (tipo, tag, atualizado e outros). A busca e as cápsulas de tipo moram na tela.
  const now = new Date();
  const owned = artifacts && viewMode.actor ? artifacts.filter((artifact) => artifactActor(artifact.type) === viewMode.actor) : artifacts;
  const totalOwned = facets && viewMode.actor ? facets.filter((artifact) => artifactActor(artifact.type) === viewMode.actor).length : owned?.length ?? 0;
  const facetDefs = artifactFacetDefs(now);
  const shown = owned ? filterByFacets(owned, facetDefs, selection) : owned;
  const buckets = artifactBucketsOf(shown ?? [], now);
  const typeFilter = selection.type?.length === 1 ? selection.type[0] : undefined;
  const typeCounts = new Map<string, number>();
  for (const artifact of owned ?? []) typeCounts.set(artifact.type, (typeCounts.get(artifact.type) ?? 0) + 1);
  const presentTypes = [...typeCounts.keys()].sort(
    (left, right) => ARTIFACT_TYPE_ORDER.indexOf(left as ArtifactDto["type"]) - ARTIFACT_TYPE_ORDER.indexOf(right as ArtifactDto["type"]),
  );
  usePublishSectionMenu("notes", {
    count: shown?.length,
    total: owned && facetsOn ? owned.length : undefined,
    facets: sectionFacets(facetViews(owned ?? [], facetDefs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    filtered: activeFilters > 0,
    onClear: clearFilters,
  });

  return (
    <main id="conteudo" className={page.frame}>
      <section className={`${page.lead} ${styles.lead}`} aria-label="Resumo dos artefatos">
        <div className={styles.headRow}>
          <h1 className={styles.screenTitle}>Artefatos</h1>
          <p className={styles.screenEyebrow}>
            {shown ? `${shown.length} de ${totalOwned} ${totalOwned === 1 ? "artefato" : "artefatos"}` : "Artefatos"}
          </p>
        </div>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Lista de artefatos">
        <div className={styles.searchRow}>
          <label className={styles.searchBox}>
            <Search aria-hidden />
            <input
              type="search"
              className={styles.searchInput}
              aria-label="Buscar nos artefatos"
              placeholder="Buscar por título, tipo ou #tag…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {activeFilters > 0 ? <button type="button" className={styles.clearButton} onClick={clearFilters}>Limpar</button> : null}
        </div>

        {presentTypes.length > 0 ? (
          <div className={styles.typeRail} role="group" aria-label="Filtrar por tipo">
            {presentTypes.map((type) => (
              <button key={type} type="button" className={styles.typeChip} aria-pressed={typeFilter === type} onClick={() => pickType(type)}>
                <ArtifactTypeCapsule type={type} />
                <span>{artifactTypeName(type)}</span>
                <span className={styles.typeCount}>{typeCounts.get(type)}</span>
              </button>
            ))}
          </div>
        ) : null}

        {typeFilter ? (
          <div className={styles.activeType}>
            <span className={styles.activeTypeText}>
              <ArtifactTypeCapsule type={typeFilter} />
              Filtrando tipo: <strong>{artifactTypeName(typeFilter)}</strong>
            </span>
            <button type="button" className={styles.clearButton} onClick={() => pickType(typeFilter)}>Remover</button>
          </div>
        ) : null}

        {notice && !error ? <p role="alert" className={styles.message}>{notice}</p> : null}
        {error ? (
          <p role="alert" className={styles.message}>Não foi possível carregar os artefatos.<button type="button" className={styles.retry} onClick={retry}>Tentar de novo</button></p>
        ) : !shown ? (
          <ListSkeleton label="Carregando artefatos…" />
        ) : shown.length === 0 ? (
          activeFilters > 0 || (artifacts?.length ?? 0) > 0 ? (
            <div className={styles.empty}>
              <FileText aria-hidden />
              <h2 className={styles.emptyTitle}>Nenhum artefato encontrado</h2>
              <p className={styles.emptyText}>Nada combina com os filtros escolhidos.</p>
              <button type="button" className={styles.emptyAction} onClick={clearFilters}>Limpar filtros</button>
            </div>
          ) : (
            <div className={styles.empty}>
              <FileText aria-hidden />
              <h2 className={styles.emptyTitle}>Nenhum artefato ainda</h2>
              <p className={styles.emptyText}>Os artefatos aparecem aqui assim que existirem.</p>
            </div>
          )
        ) : (
          <div className={styles.buckets}>
            {buckets.map((bucket) => (
              <section key={bucket.key} aria-labelledby={`artefatos-${bucket.key}`}>
                <h2 id={`artefatos-${bucket.key}`} className={styles.bucketLabel}>
                  <span>{bucket.title}</span><span>{bucket.artifacts.length}</span>
                </h2>
                <ul className={styles.artifactList}>
                  {bucket.artifacts.map((artifact) => (
                    <ArtifactRow key={artifact.id} artifact={artifact} userId={userId} now={now} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
