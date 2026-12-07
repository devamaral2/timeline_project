"use client";

import type { ProjectMarkCatalogDto } from "@repo/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { getProjectMarkCatalog } from "@/lib/api/projects";

/**
 * O catálogo da marca do projeto no navegador (ADR 0034): um só para a página e guardado no `localStorage`, para as
 * marcas aparecerem na hora e sem rede. A primeira marca montada confere com o servidor se ele mudou; um glifo que ele
 * não tem o busca de novo. A falha não vira erro de tela: a marca fica vazia, e a próxima a montar tenta outra vez.
 */

const STORAGE_KEY = "braid-project-mark-catalog";

/** `undefined` enquanto o que está guardado no navegador não foi lido. */
let catalog: ProjectMarkCatalogDto | null | undefined;
/** O servidor já respondeu nesta carga da página. */
let revalidated = false;
let loading: Promise<boolean> | null = null;
/** Os glifos desconhecidos que já motivaram uma busca, por versão: um que o servidor também não tem não repete. */
const asked = new Set<string>();
const listeners = new Set<() => void>();

/** Uma entrada guardada com `id` e `label` em texto; o resto de cada lista se confere à parte. */
function isOption(value: { id?: unknown; label?: unknown } | null | undefined): boolean {
  return typeof value?.id === "string" && typeof value.label === "string";
}

/** Confere cada entrada: um catálogo guardado pela metade vale como nenhum, e a busca o substitui. */
export function isCatalog(value: unknown): value is ProjectMarkCatalogDto {
  const candidate = value as Partial<ProjectMarkCatalogDto> | null | undefined;
  return (
    typeof candidate?.version === "string" &&
    typeof candidate.grid === "number" &&
    typeof candidate.strokeWidth === "number" &&
    Array.isArray(candidate.categories) &&
    candidate.categories.every(isOption) &&
    Array.isArray(candidate.colors) &&
    candidate.colors.every((color) => isOption(color) && (color.hue === null || typeof color.hue === "number")) &&
    Array.isArray(candidate.glyphs) &&
    candidate.glyphs.every(
      (glyph) =>
        isOption(glyph) &&
        typeof glyph.category === "string" &&
        Array.isArray(glyph.paths) &&
        glyph.paths.every((path) => typeof path === "string"),
    )
  );
}

function readStored(): ProjectMarkCatalogDto | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    return isCatalog(stored) ? stored : null;
  } catch {
    return null;
  }
}

function current(): ProjectMarkCatalogDto | null {
  if (catalog === undefined) catalog = readStored();
  return catalog;
}

function keep(next: ProjectMarkCatalogDto): void {
  catalog = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Sem espaço ou sem armazenamento: vale só nesta página.
  }
  for (const listener of listeners) listener();
}

/**
 * Busca o catálogo, mandando a versão guardada; uma busca de cada vez. Falso quando o servidor não trouxe resposta
 * que sirva. A busca é dada por encerrada antes de o catálogo novo ser avisado: quem o recebe pode pedir outra.
 */
function load(): Promise<boolean> {
  loading ??= getProjectMarkCatalog(current()?.version).then(
    (received) => {
      loading = null;
      // `undefined` é o 304: o guardado continua valendo.
      if (received !== undefined && !isCatalog(received)) return false;
      revalidated = true;
      if (received) keep(received);
      return true;
    },
    () => {
      loading = null;
      return false;
    },
  );
  return loading;
}

function ensure(glyph: string | undefined): void {
  if (!revalidated) {
    void load();
    return;
  }
  const known = current();
  if (!glyph || !known || known.glyphs.some((item) => item.id === glyph)) return;
  const key = `${known.version}:${glyph}`;
  if (asked.has(key)) return;
  asked.add(key);
  void load().then((answered) => {
    if (!answered) asked.delete(key);
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * O catálogo, ou `null` enquanto não há nenhum. `glyph` é o que quem chama quer desenhar. No servidor e na hidratação
 * é sempre `null`.
 */
export function useProjectMarkCatalog(glyph?: string): ProjectMarkCatalogDto | null {
  const snapshot = useSyncExternalStore(subscribe, current, () => null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a chegada de um catálogo reavalia o glifo.
  useEffect(() => ensure(glyph), [glyph, snapshot]);

  return snapshot;
}

/** Só para testes: esquece o que está na memória, como um recarregamento da página. */
export function resetMarkCatalogStore(): void {
  catalog = undefined;
  revalidated = false;
  loading = null;
  asked.clear();
}

/** Só para testes: começa com um catálogo já carregado e conferido, sem ida à rede. */
export function seedMarkCatalogStore(seed: ProjectMarkCatalogDto): void {
  resetMarkCatalogStore();
  catalog = seed;
  revalidated = true;
}
