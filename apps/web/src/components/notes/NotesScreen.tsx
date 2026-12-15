"use client";

import type { ArtifactDto } from "@repo/contracts";
import { FileText } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import { StatusPager } from "@/components/ui/status-tabs";
import page from "@/components/ui/page.module.css";
import { type ArtifactFilters, listArtifacts } from "@/lib/api/artifacts";
import { artifactTypeGroupsOf, openTypeOf } from "@/lib/artifacts/artifact-type-groups";
import { artifactFacetDefs } from "@/lib/artifacts/artifact-facets";
import { artifactActor, artifactCountLabel, artifactTypeHue, artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useViewMode } from "@/lib/tasks/view-mode";
import { ArtifactRow } from "./ArtifactRow";
import { TypeGlyph } from "./NoteSheet";
import styles from "./notes.module.css";

/** Espera depois da última tecla antes de consultar a API pelo texto. */
const SEARCH_DEBOUNCE_MS = 250;
const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar os artefatos. Tente novamente.";

/**
 * Os artefatos do usuário numa faixa de glifos, uma coluna por tipo presente (na ordem dos tipos, com o desenho e a
 * contagem, sem nome na tela) e um painel por tipo, do mais recente para o mais antigo: tocar numa coluna ou arrastar a
 * faixa, a borda ou a lista troca de tipo (`StatusPager`). Não há coluna "Todos": a lista já era repartida por tipo. O
 * topo é o de Tarefas: só a contagem em mono. O texto buscado é parâmetro da consulta à API; de quem é o artefato e as
 * fichas (tag, atualizado, outros) estreitam na tela o que a consulta devolveu, e as colunas contam o que sobra. A
 * busca e as fichas moram no menu da barra inferior.
 */
export function NotesScreen({ userId }: { userId: string }) {
  const [artifacts, setArtifacts] = useState<ArtifactDto[] | null>(null);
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
  /** O tipo aberto; sem ele ou quando ele some do que está à vista (um filtro), abre o primeiro tipo presente. */
  const [openType, setOpenType] = useState<string | null>(null);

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

  function clearFilters() {
    setQuery("");
    setSearch("");
    setSelection({});
  }

  // O menu da barra inferior: a busca e as fichas (tipo, tag, atualizado e outros), como em Tarefas.
  const now = new Date();
  const owned = artifacts && viewMode.actor ? artifacts.filter((artifact) => artifactActor(artifact.type) === viewMode.actor) : artifacts;
  const facetDefs = artifactFacetDefs(now);
  const shown = owned ? filterByFacets(owned, facetDefs, selection) : owned;
  const groups = artifactTypeGroupsOf(shown ?? []);
  const open = openTypeOf(groups, openType);
  usePublishSectionMenu("notes", {
    count: shown?.length,
    total: owned && facetsOn ? owned.length : undefined,
    facets: sectionFacets(facetViews(owned ?? [], facetDefs, selection), (facetId, value) => setSelection((current) => toggleFacet(current, facetId, value))),
    search: { label: "Buscar nos artefatos", value: query, onChange: setQuery },
    filtered: activeFilters > 0,
    onClear: clearFilters,
  });

  return (
    <main id="conteudo" className={page.frame}>
      <section className={page.lead} aria-label="Resumo dos artefatos">
        <div className={styles.headRow}>
          <h1 className={page.eyebrow}>{shown ? artifactCountLabel(shown.length) : "Artefatos"}</h1>
        </div>
      </section>

      <section className={`${page.body} ${styles.body}`} aria-label="Lista de artefatos">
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
          <StatusPager
            label="Artefatos por tipo"
            idPrefix="artefatos"
            tabs={groups.map((group) => {
              const hue = artifactTypeHue(group.type);
              return {
                key: group.type as string,
                name: artifactTypeName(group.type),
                icon: <TypeGlyph type={artifactVisualType(group.type)} />,
                count: group.artifacts.length,
                color: hue === null ? "foreground" : "kind",
                hue,
              } as const;
            })}
            value={open as string}
            onChange={setOpenType}
            pageAnywhere
            renderPanel={(key) => (
              <ul className={styles.artifactList} aria-label={artifactTypeName(key)}>
                {(groups.find((group) => group.type === key)?.artifacts ?? []).map((artifact) => (
                  <ArtifactRow key={artifact.id} artifact={artifact} userId={userId} now={now} />
                ))}
              </ul>
            )}
          />
        )}
      </section>
    </main>
  );
}
