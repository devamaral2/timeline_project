"use client";

import type { ArtifactDto } from "@repo/contracts";
import { Bookmark, FileText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { agendaRefreshEvent } from "@/components/agenda/agenda-refresh";
import { ListSkeleton } from "@/components/ui/list-skeleton";
import page from "@/components/ui/page.module.css";
import { StatusPager, type StatusTabTone } from "@/components/ui/status-tabs";
import tabStyles from "@/components/ui/status-tabs.module.css";
import { type ArtifactFilters, listArtifacts, setArtifactBookmark } from "@/lib/api/artifacts";
import { type ArtifactSwipeAction, afterBookmark, artifactSwipe } from "@/lib/artifacts/artifact-swipe";
import { SAVED_KEY, allArtifactTypeGroupsOf, initialPanelOf, openPanelOf, savedArtifactsOf } from "@/lib/artifacts/artifact-type-groups";
import { artifactFacetDefs } from "@/lib/artifacts/artifact-facets";
import { artifactActor, artifactCountLabel, artifactTypeHue, artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { type FacetSelection, facetSelectionCount, facetViews, filterByFacets, toggleFacet } from "@/lib/filters/facets";
import { usePullRefresh } from "@/lib/navigation/pull-refresh";
import { sectionFacets, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { useReadOnly } from "@/lib/session/read-only-store";
import { placeLeaving, showLeaving, useSwipeLeaving } from "@/lib/swipe/swipe-leaving";
import { useViewMode } from "@/lib/tasks/view-mode";
import { ArtifactRow } from "./ArtifactRow";
import { TypeGlyph } from "./NoteSheet";
import styles from "./notes.module.css";

/** Espera depois da última tecla antes de consultar a API pelo texto. */
const SEARCH_DEBOUNCE_MS = 250;
const REFRESH_FAILURE_MESSAGE = "Não foi possível atualizar os artefatos. Tente novamente.";
const BOOKMARK_FAILURE_MESSAGE = "Não foi possível guardar a mudança em Salvos. Tente novamente.";

/** A cor que a coluna de destino toma enquanto a linha chega a ela: salvar acende Salvos; tirar apaga a coluna que a recebe. */
const LANDING_TONE: Record<ArtifactSwipeAction["kind"], StatusTabTone> = { save: "accent", unsave: "muted" };

/**
 * Os artefatos do usuário numa faixa de glifos: primeiro a coluna Salvos (o marcador, sempre presente, mesmo vazia), depois uma
 * coluna por tipo presente (na ordem dos tipos, com o desenho e a contagem, sem nome na tela), cada uma com a largura do que leva e
 * o mesmo espaço entre elas, e um painel por coluna: Salvos do salvo mais recentemente para o mais antigo, os tipos do mais
 * recente para o mais antigo. Tocar numa coluna ou arrastar a faixa ou a borda da tela (24 px) troca de painel (`StatusPager`);
 * no meio da lista o arrasto é da linha, que desliza para a direita: guarda o artefato em Salvos ou, no que já está salvo, o tira
 * de lá (ADR 0048). O artefato salvo aparece em Salvos e no painel do tipo dele. Nada na lista apaga: excluir só existe no
 * detalhe. Não há coluna "Todos": a lista já era repartida por tipo. O topo é o de Tarefas: só a contagem em mono. O texto buscado é parâmetro da consulta à API; de quem é o artefato e as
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
  /**
   * O painel aberto (`SAVED_KEY` ou um tipo). A tela abre em Salvos se há algo salvo, senão no primeiro tipo, e fica onde a pessoa
   * a deixou; quando o tipo some do que está à vista (um filtro), abre o primeiro tipo presente.
   */
  const [openType, setOpenType] = useState<string | null>(null);
  /** As linhas que um gesto está movendo: ficam onde estavam até a animação terminar (`useSwipeLeaving`). */
  const { leaving, hold, reveal, drop } = useSwipeLeaving<ArtifactDto>();
  /** A coluna para onde uma linha está indo, e a cor da ação. */
  const [landing, setLanding] = useState<{ key: string; tone: StatusTabTone } | null>(null);
  /** Sobe quando um gesto não gravou: as linhas se refazem e a que ficou fechada volta. */
  const [epoch, setEpoch] = useState(0);
  /** Os gestos soltos cuja linha ainda não terminou: trocar de painel no meio da animação desmonta a linha e a leva junto. */
  const pending = useRef(new Map<string, ArtifactSwipeAction>());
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
        setOpenType((chosen) => chosen ?? initialPanelOf(data));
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

  /** Põe o artefato como era antes de um gesto que não gravou. */
  const restore = (before: ArtifactDto) => setArtifacts((current) => current?.map((item) => (item.id === before.id ? before : item)) ?? current);

  // Ao soltar numa parada a gravação parte, e a linha fica guardada como era, para não mudar de painel no meio da animação. Se o
  // servidor recusa, o artefato volta ao que era, a linha se refaz e a tela avisa.
  async function swipe(artifact: ArtifactDto, action: ArtifactSwipeAction) {
    setNotice(null);
    hold(artifact);
    pending.current.set(artifact.id, action);
    try {
      await setArtifactBookmark(artifact.id, action.bookmarked);
    } catch {
      pending.current.delete(artifact.id);
      restore(artifact);
      drop(artifact.id);
      setLanding(null);
      setEpoch((current) => current + 1);
      setNotice(BOOKMARK_FAILURE_MESSAGE);
    }
  }

  // A linha passou a mostrar o estado novo: a tela antecipa o artefato (Salvos e as contagens acompanham) e a coluna de destino
  // toma a cor da ação.
  function swipeChanged(artifact: ArtifactDto, action: ArtifactSwipeAction) {
    reveal(artifact.id);
    setArtifacts((current) => current?.map((item) => (item.id === artifact.id ? afterBookmark(item, action.bookmarked, new Date()) : item)) ?? current);
    // Salvar chega a Salvos; tirar de Salvos devolve a linha ao painel do tipo, e tirar no painel do tipo só apaga a marca de Salvos.
    const key = action.bookmarked ? SAVED_KEY : openPanel === SAVED_KEY ? artifact.type : SAVED_KEY;
    setLanding({ key, tone: LANDING_TONE[action.kind] });
  }

  // A linha terminou de sair: daqui em diante ela mora onde o estado novo a põe.
  function swipeLeft(artifact: ArtifactDto) {
    pending.current.delete(artifact.id);
    drop(artifact.id);
    setLanding(null);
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
  const groups = allArtifactTypeGroupsOf(placed ?? []);
  const savedHere = savedArtifactsOf(placed ?? []);
  const savedCount = savedArtifactsOf(current ?? []).length;
  const openPanel = openPanelOf(groups, openType);

  // Trocar de painel no meio da animação desmonta a linha antes de ela avisar o fim: o estado novo entra na hora e a linha deixa de
  // ficar guardada.
  // biome-ignore lint/correctness/useExhaustiveDependencies: so a troca de painel dispara; `pending` e um ref e `drop` e estavel.
  useEffect(() => {
    if (pending.current.size === 0) return;
    const now = new Date();
    const flushed = new Map(pending.current);
    pending.current.clear();
    setArtifacts((current) => current?.map((item) => {
      const action = flushed.get(item.id);
      return action ? afterBookmark(item, action.bookmarked, now) : item;
    }) ?? current);
    for (const id of flushed.keys()) drop(id);
    setLanding(null);
  }, [openPanel]);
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
            sizing="content"
            tabs={[
              { key: SAVED_KEY, name: "Salvos", icon: <Bookmark strokeWidth={1.75} />, count: savedCount, color: "accent" } as const,
              ...groups.map((group) => {
                const hue = artifactTypeHue(group.type);
                return {
                  key: group.type as string,
                  name: artifactTypeName(group.type),
                  icon: <TypeGlyph type={artifactVisualType(group.type)} />,
                  count: group.artifacts.length,
                  color: hue === null ? "foreground" : "kind",
                  hue,
                } as const;
              }),
            ]}
            value={openPanel}
            onChange={setOpenType}
            landing={landing}
            renderPanel={(key) => {
              const saved = key === SAVED_KEY;
              const rows = saved ? savedHere : (groups.find((group) => group.type === key)?.artifacts ?? []);
              if (rows.length === 0) return <p className={tabStyles.empty}>{saved ? "Nada salvo ainda." : "Nenhum artefato aqui."}</p>;
              return (
                <ul className={styles.artifactList} aria-label={saved ? "Salvos" : artifactTypeName(key)}>
                  {rows.map((placedArtifact) => (
                    <ArtifactRow
                      key={`${placedArtifact.id}:${epoch}`}
                      // A linha fica onde o artefato de antes do gesto a põe, mas mostra o artefato como ele é agora.
                      artifact={latest.get(placedArtifact.id) ?? placedArtifact}
                      userId={userId}
                      now={now}
                      showSaved={!saved}
                      swipe={readOnly ? undefined : artifactSwipe(placedArtifact, saved ? "saved" : "type")}
                      onSwipe={(row, action) => void swipe(row, action)}
                      onSwipeChange={swipeChanged}
                      onSwipeLeave={swipeLeft}
                    />
                  ))}
                </ul>
              );
            }}
          />
        )}
      </section>
    </main>
  );
}
