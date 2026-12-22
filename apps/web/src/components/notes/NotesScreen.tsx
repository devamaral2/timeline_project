"use client";

import type { ArtifactDto } from "@repo/contracts";
import { FileText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { type ArtifactFilters, listArtifacts, setArtifactBookmark } from "@/lib/api/artifacts";
import { artifactFacetDefs } from "@/lib/artifacts/artifact-facets";
import { artifactActor, artifactCountLabel } from "@/lib/artifacts/artifact-model";
import { type ArtifactSwipeAction, afterBookmark, artifactSwipe, withBookmark } from "@/lib/artifacts/artifact-swipe";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useReadOnly } from "@/lib/session/read-only-store";
import { placeLeaving, showLeaving, useRowRetries, useSwipeLeaving } from "@/lib/swipe/swipe-leaving";
import { useViewMode } from "@/lib/tasks/view-mode";
import { ArtifactRow } from "./ArtifactRow";
import styles from "./notes.module.css";

/** Espera depois da última tecla antes de consultar a API pelo texto. */
const SEARCH_DEBOUNCE_MS = 250;
const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar os artefatos. Tente novamente.";
const BOOKMARK_FAILURE_MESSAGE = "Não foi possível guardar a mudança em Salvos. Tente novamente.";

/**
 * Os artefatos do usuário numa lista só, corrida: o mesmo card para todos os tipos, do atualizado mais recentemente para o mais
 * antigo (a ordem da API), sem divisão por tipo nem por dia. Escolher o que ver é só no menu que abre ao tocar na aba Artefatos:
 * a busca e as fichas (tag, atualizado, outros). A linha desliza para a direita e guarda o artefato em Salvos ou, no que já está
 * salvo, o tira de lá (ADR 0048); ela fica onde está e só troca a marca. Nada na lista apaga: excluir só existe no detalhe. O
 * topo é o de Tarefas: só a contagem em mono. O texto buscado é parâmetro da consulta à API; de quem é o artefato e as fichas
 * estreitam na tela o que a consulta devolveu.
 */
export function NotesScreen({ userId }: { userId: string }) {
  const [artifacts, setArtifacts] = useState<ArtifactDto[] | null>(null);
  const [error, setError] = useState(false);
  /** O aviso de uma recarga pedida pelo puxão que falhou: a lista fica na tela. */
  const [notice, setNotice] = useState<string | null>(null);
  /** O aviso de um gesto de Salvos que não gravou: só o próximo gesto o tira, não uma leitura da lista que dê certo. */
  const [bookmarkNotice, setBookmarkNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // Quem puxou a tela para recarregar espera aqui o fim da leitura que pediu.
  const pullDone = useRef<(() => void) | null>(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  /** As fichas escolhidas na gaveta de filtros. */
  const [selection, setSelection] = useState<FacetSelection>({});
  const viewMode = useViewMode();
  /** As linhas que um gesto está movendo: ficam onde estavam até a animação terminar (`useSwipeLeaving`). */
  const { leaving, hold, reveal, drop } = useSwipeLeaving<ArtifactDto>();
  /** Conta, por artefato, os gestos que não gravaram: só a linha que falhou se refaz. */
  const { keyOf, retry: retryRow } = useRowRetries();
  /**
   * As gravações de Salvos em curso por artefato: a fila (uma depois da outra), o número do gesto mais recente e a marca que o
   * servidor confirmou por último.
   */
  /** Os artefatos cujo último gesto a gravação recusou: o relógio da linha antiga pode disparar antes de a tela desenhar a recusa. */
  const refused = useRef(new Set<string>());
  const bookmarkWrites = useRef(new Map<string, { chain: Promise<void>; latest: number; committed: string | undefined; intent: boolean }>());
  const readOnly = useReadOnly();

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

  /** Põe no artefato a marca de Salvos `at`; o resto fica como a última leitura o trouxe. */
  const markAs = (id: string, at: string | undefined) => setArtifacts((current) => current?.map((item) => (item.id === id ? withBookmark(item, at) : item)) ?? current);

  // Ao soltar numa parada a gravação parte, e a linha fica guardada como era até a animação terminar. As gravações de um artefato
  // vão uma depois da outra (a linha aceita outro gesto antes de a primeira voltar), e só o gesto mais recente decide a tela:
  // quando ele volta, o artefato fica com o que o servidor guardou, mesmo que uma leitura no meio tenha trazido a marca de antes;
  // se ele falha, volta a última marca que o servidor confirmou, a linha se refaz e a tela avisa.
  async function swipe(artifact: ArtifactDto, action: ArtifactSwipeAction) {
    setBookmarkNotice(null);
    refused.current.delete(artifact.id);
    hold(artifact);
    const writes = bookmarkWrites.current;
    const entry = writes.get(artifact.id) ?? { chain: Promise.resolve(), latest: 0, committed: artifact.bookmarkedAt, intent: action.bookmarked };
    entry.intent = action.bookmarked;
    const token = entry.latest + 1;
    entry.latest = token;
    const write = entry.chain.then(() => setArtifactBookmark(artifact.id, action.bookmarked));
    entry.chain = write.then(
      () => undefined,
      () => undefined,
    );
    writes.set(artifact.id, entry);
    try {
      await write;
      // Salvar de novo o que já estava salvo mantém o instante (o servidor também).
      entry.committed = action.bookmarked ? (entry.committed ?? new Date().toISOString()) : undefined;
      if (entry.latest !== token) return;
      writes.delete(artifact.id);
      markAs(artifact.id, entry.committed);
    } catch {
      if (entry.latest !== token) return;
      writes.delete(artifact.id);
      refused.current.add(artifact.id);
      markAs(artifact.id, entry.committed);
      drop(artifact.id);
      retryRow(artifact.id);
      setBookmarkNotice(BOOKMARK_FAILURE_MESSAGE);
    }
  }

  // A linha passou a mostrar o estado novo: a tela antecipa o artefato (a marca de Salvos acompanha).
  // Se o servidor já recusou, o fim da animação não antecipa nada: a tela refaz a linha com o que ele guardou.
  function swipeChanged(artifact: ArtifactDto, action: ArtifactSwipeAction) {
    if (refused.current.has(artifact.id)) return;
    reveal(artifact.id);
    setArtifacts((current) => current?.map((item) => (item.id === artifact.id ? afterBookmark(item, action.bookmarked, new Date()) : item)) ?? current);
  }

  // A linha terminou o gesto: daqui em diante ela mostra o estado novo. Se ela saiu da tela antes de mostrar (um filtro a
  // escondeu no meio da animação), a tela põe aqui a marca que o gesto pediu, enquanto a gravação dele está em curso: quem tirar
  // o filtro vê a marca nova e pode desfazê-la.
  function swipeLeft(artifact: ArtifactDto) {
    const pending = bookmarkWrites.current.get(artifact.id);
    if (pending) setArtifacts((current) => current?.map((item) => (item.id === artifact.id ? afterBookmark(item, pending.intent, new Date()) : item)) ?? current);
    drop(artifact.id);
  }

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
  // A linha de saída mostra e conta o artefato como era até fechar de volta, ainda que a gravação já tenha voltado: a tela segue a
  // animação, não a rede. A linha fica no painel onde estava até a animação terminar.
  const current = useMemo(() => (shown ? showLeaving(shown, leaving) : null), [shown, leaving]);
  const placed = useMemo(() => (shown ? placeLeaving(shown, leaving) : null), [shown, leaving]);
  const latest = useMemo(() => new Map((current ?? []).map((artifact) => [artifact.id, artifact])), [current]);
  // A faixa leva todos os tipos, tambem os que ainda nao tem artefato: ela passa da tela e o dedo a rola de lado.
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
        {(bookmarkNotice ?? notice) && !error ? <p role="alert" className={styles.message}>{bookmarkNotice ?? notice}</p> : null}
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
          <ul className={styles.artifactList} aria-label="Artefatos">
            {(placed ?? []).map((placedArtifact) => (
              <ArtifactRow
                key={keyOf(placedArtifact.id)}
                // A linha fica onde o artefato de antes do gesto a põe, mas mostra o artefato como ele é agora.
                artifact={latest.get(placedArtifact.id) ?? placedArtifact}
                userId={userId}
                now={now}
                showSaved
                swipe={readOnly ? undefined : artifactSwipe(placedArtifact)}
                onSwipe={(row, action) => void swipe(row, action)}
                onSwipeChange={swipeChanged}
                onSwipeLeave={swipeLeft}
              />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
