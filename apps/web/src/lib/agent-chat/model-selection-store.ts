"use client";

import { effectiveSelection, type FreeUsageDto, type ModelEffort, type ModelOptionsDto, type ModelProvider, type ModelSelection } from "@repo/contracts";
import { useCallback, useSyncExternalStore } from "react";
import { getFreeUsage } from "@/lib/api/providers";
import { ModelOffError, getModelOptions } from "@/lib/api/requests";
import { type ModelFavorite, readStoredFavorites, toggleFavorite, writeStoredFavorites } from "./model-favorites";
import {
  type StoredModelSelection, defaultSelectionState, providerOf, resolveSelection, withEffort, withModel, withProvider,
} from "./model-selection";

/**
 * A escolha de provedor, modelo e esforço, uma só para a página: o campo do chat e o campo de edição do detalhe
 * mostram a mesma e a mandam em todo pedido. O que o servidor oferece (`options`) é lido uma vez e guardado até
 * alguém pedir de novo; o padrão da pessoa vem do servidor (`options.default`), e trocar numa conversa não o muda.
 */
export type ModelSelectionStatus = "idle" | "loading" | "ready" | "off" | "error";

interface Snapshot {
  /** O que o servidor oferece; `null` antes da leitura e quando nenhum provedor está ligado (404). */
  options: ModelOptionsDto | null;
  /** A escolha atual e o ultimo modelo de cada provedor, ja conferidos contra `options`. */
  state: StoredModelSelection | null;
  /** Os modelos favoritos, na ordem em que foram guardados; lidos do aparelho junto com as opcoes. */
  favorites: readonly ModelFavorite[];
  /** `off` é o 404 de quem ainda não ligou nenhum provedor; `error`, uma falha de rede. */
  status: ModelSelectionStatus;
  /**
   * O uso grátis (spec #436): o que o servidor disse junto das opções, ou, em `off`, o que ele diz agora (o total acabou?).
   * `null` antes de saber, ou sem uso grátis neste ambiente.
   */
  free: FreeUsageDto | null;
}

const EMPTY: Snapshot = { options: null, state: null, favorites: [], status: "idle", free: null };

let snapshot: Snapshot = EMPTY;
/** A leitura em curso: quem pede as opcoes enquanto ela anda espera a mesma. */
let loading: Promise<ModelOptionsDto> | null = null;
/** A ultima leitura disse que a pessoa nao tem provedor: quem so quer a escolha nao pergunta de novo a cada pedido. */
let off: ModelOffError | null = null;
/**
 * De onde veio a escolha em memória, que diz o que uma releitura das opções faz com ela: a do padrão acompanha o padrão
 * novo do servidor; a da pessoa é conferida contra as opções; a de uma conversa fica como está (chave apagada ou modelo
 * aposentado viram o erro do servidor, nunca outro provedor em silêncio).
 */
type SelectionOrigin = "default" | "pick" | "conversation";
let origin: SelectionOrigin = "default";
const listeners = new Set<() => void>();

function publish(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function commit(state: StoredModelSelection): void {
  // Uma escolha feita agora manda sobre a leitura em curso de uma conversa nova.
  origin = "pick";
  publish({ ...snapshot, state });
}

/**
 * Le as opcoes do servidor e confere a escolha contra elas. Uma leitura que deu certo vale ate `fresh` pedir outra.
 * Sem nenhum provedor com chave a API responde 404 e isto lanca `ModelOffError`, que fica lembrado ate um `fresh`
 * (o comando de modelo, "Nova conversa"); uma falha de rede nao e lembrada nem apaga o que ja foi lido.
 * A releitura trata a escolha conforme a origem dela (`SelectionOrigin`).
 */
export function loadModelOptions(fresh = false): Promise<ModelOptionsDto> {
  if (loading) return loading;
  if (!fresh && snapshot.options) return Promise.resolve(snapshot.options);
  if (!fresh && off) return Promise.reject(off);
  if (!snapshot.options) publish({ ...snapshot, status: "loading" });
  loading = getModelOptions().then(
    (options) => {
      loading = null;
      off = null;
      const state = origin === "conversation" && snapshot.state ? snapshot.state
        : resolveSelection(options, origin === "pick" ? snapshot.state : null);
      publish({ options, state, favorites: readStoredFavorites(), status: "ready", free: options.free ?? null });
      return options;
    },
    (error: unknown) => {
      loading = null;
      if (error instanceof ModelOffError) {
        off = error;
        // O modo saiu do ar: o seletor nao mostra uma lista que o servidor ja nao oferece.
        publish({ ...snapshot, options: null, status: "off", free: null });
        // Sem provedor e sem grátis: o aviso precisa saber se o total acabou. Por trás; falhar deixa o aviso comum.
        void getFreeUsage().then(
          (free) => { if (off && snapshot.status === "off") publish({ ...snapshot, free }); },
          () => undefined,
        );
      } else {
        publish({ ...snapshot, status: snapshot.options ? "ready" : "error" });
      }
      throw error;
    },
  );
  return loading;
}

export function modelSelectionStatus(): ModelSelectionStatus {
  return snapshot.status;
}

/**
 * A escolha de agora, sem ler nada: `undefined` enquanto as opcoes nao chegaram ou quando nao ha provedor. E a que um
 * pedido leva: o nivel e as chaves que o modelo aceita (o que a pessoa pediu segue guardado, e volta noutro modelo).
 */
export function currentModelSelection(): ModelSelection | undefined {
  const { options, state } = snapshot;
  return options && state ? effectiveSelection(state.current, options.companies) : undefined;
}

export function currentModelOptions(): ModelOptionsDto | null {
  return snapshot.options;
}

/** O uso grátis que o seletor mostra agora; `null` sem ele. */
export function currentFreeUsage(): FreeUsageDto | null {
  return snapshot.free;
}

/**
 * A escolha que um pedido leva: a que o campo mostra. Le as opcoes se ainda nao leu; sem o modo modelo (ou sem
 * rede) o pedido vai sem escolha e roda com o modelo do servidor.
 */
export async function modelSelectionForRequest(): Promise<ModelSelection | undefined> {
  try {
    await loadModelOptions();
  } catch {
    return undefined;
  }
  return currentModelSelection();
}

/** Volta o seletor ao padrão da pessoa (conversa nova), sem tocar no padrão gravado no servidor. */
export function resetModelSelection(): void {
  origin = "default";
  if (!snapshot.options) {
    publish({ ...snapshot, state: null });
    return;
  }
  publish({ ...snapshot, state: defaultSelectionState(snapshot.options) });
}

/** Mostra no seletor o modelo de uma conversa aberta (o que o servidor gravou nela). */
export function setModelSelection(selection: ModelSelection | null | undefined): void {
  if (!selection) {
    resetModelSelection();
    return;
  }
  origin = "conversation";
  // A conversa guarda o que valeu no pedido. Se e o que o seletor ja leva, o nivel e as chaves pedidos ficam.
  if (isCurrent(selection)) return;
  publish({ ...snapshot, state: { current: selection, models: { [selection.provider]: selection.model } } });
}

function isCurrent({ provider, model, effort, fast, ultracode }: ModelSelection): boolean {
  const current = currentModelSelection();
  return current?.provider === provider && current.model === model && current.effort === effort
    && !current.fast === !fast && !current.ultracode === !ultracode;
}

/** Troca de provedor: retoma o modelo que ele tinha na ultima vez. Devolve a escolha nova, ou nada se ele nao existe aqui. */
export function chooseModelProvider(provider: ModelProvider): ModelSelection | undefined {
  const { options, state } = snapshot;
  if (!options || !providerOf(options, provider)) return undefined;
  const next = withProvider(options, state ?? resolveSelection(options, null), provider);
  commit(next);
  return currentModelSelection();
}

/**
 * Troca o modelo. Com `provider`, troca os dois de uma vez: a aba de favoritos e a de outro provedor escolhem um
 * modelo que nao e do provedor atual. Um modelo que o provedor nao oferece nao muda nada.
 */
export function chooseModel(model: string, provider?: ModelProvider): void {
  const { options, state } = snapshot;
  if (!state || !options) return;
  const target = provider ?? state.current.provider;
  if (!providerOf(options, target)?.models.some((entry) => entry.id === model)) return;
  commit(withModel(target === state.current.provider ? state : withProvider(options, state, target), model));
}

/** Guarda ou tira um modelo dos favoritos da folha; a lista fica no aparelho. */
export function toggleModelFavorite(provider: ModelProvider, model: string): void {
  const favorites = toggleFavorite(snapshot.favorites, provider, model);
  publish({ ...snapshot, favorites });
  writeStoredFavorites(favorites);
}

export function chooseModelEffort(effort: ModelEffort): void {
  if (snapshot.state) commit(withEffort(snapshot.state, effort));
}

/** So para os testes: cada um comeca sem opcoes lidas e sem escolha em memoria. */
export function resetModelSelectionStore(): void {
  loading = null;
  off = null;
  origin = "default";
  snapshot = EMPTY;
  for (const listener of listeners) listener();
}

/** O que um campo precisa para mostrar o seletor: o que o servidor oferece, a escolha e como troca-la. */
export interface ModelSelectionControls {
  options: ModelOptionsDto | null;
  selection: ModelSelection | null;
  /** Os modelos favoritos da folha da escolha, na ordem em que foram guardados. */
  favorites: readonly ModelFavorite[];
  /** `off` quando a pessoa ainda não ligou nenhum provedor (o campo explica e leva a Configurações). */
  status: ModelSelectionStatus;
  /** O uso grátis (spec #436): o saldo, ou, em `off`, se o total acabou. */
  free?: FreeUsageDto | null;
  chooseProvider: (provider: ModelProvider) => void;
  /** Troca o modelo; com `provider`, o provedor junto (a escolha feita na aba de favoritos ou de outro provedor). */
  chooseModel: (model: string, provider?: ModelProvider) => void;
  chooseEffort: (effort: ModelEffort) => void;
  toggleFavorite: (provider: ModelProvider, model: string) => void;
  /**
   * Le as opcoes do servidor de novo, por tras: o campo que aparece mostra o que o servidor oferece agora, e ate a
   * resposta chegar vale o que ja foi lido. Nunca rejeita: sem o modo modelo o campo so fica sem o seletor.
   */
  load: () => Promise<void>;
}

const getSnapshot = () => snapshot;
const getServerSnapshot = () => EMPTY;

/** A escolha de modelo para um campo: acompanha as trocas feitas em qualquer outro campo da pagina. */
export function useModelSelection(): ModelSelectionControls {
  const { options, state, favorites, status, free } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const chooseProvider = useCallback((provider: ModelProvider) => {
    chooseModelProvider(provider);
  }, []);
  const load = useCallback(() => loadModelOptions(true).then(() => undefined, () => undefined), []);
  return {
    options,
    selection: options ? (state?.current ?? null) : null,
    favorites,
    status,
    free,
    chooseProvider,
    chooseModel,
    chooseEffort: chooseModelEffort,
    toggleFavorite: toggleModelFavorite,
    load,
  };
}
