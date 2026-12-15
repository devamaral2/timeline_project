import { useCallback, useState } from "react";

/**
 * As linhas que estão de saída depois de um gesto (`SwipeRow`). A gravação parte ao soltar, mas a tela segue a animação da
 * linha, não a resposta do servidor: até a linha fechar de volta ela mostra e conta o item como era (`shown` falso); daí até
 * a animação terminar ela mostra o estado novo, ainda no lugar de antes. Este mapa guarda o item como era ao soltar.
 */
export type Leaving<T> = Readonly<Record<string, { before: T; shown: boolean }>>;

/**
 * Onde cada item aparece enquanto está de saída: os que saem entram como eram antes do gesto (para ficar na mesma aba e na
 * mesma posição); os demais, como estão.
 */
export function placeLeaving<T extends { id: string }>(items: readonly T[], leaving: Leaving<T>): T[] {
  return items.map((item) => leaving[item.id]?.before ?? item);
}

/**
 * O que a linha mostra e o que as abas contam: o item de antes enquanto a linha não passou a mostrar o estado novo (mesmo que
 * a gravação já tenha voltado); depois, o item como está.
 */
export function showLeaving<T extends { id: string }>(items: readonly T[], leaving: Leaving<T>): T[] {
  return items.map((item) => {
    const entry = leaving[item.id];
    return entry && !entry.shown ? entry.before : item;
  });
}

export function useSwipeLeaving<T extends { id: string }>(): {
  leaving: Leaving<T>;
  /** Ao soltar: guarda o item como está agora. */
  hold: (before: T) => void;
  /** A linha passou a mostrar o estado novo. */
  reveal: (id: string) => void;
  /** A animação terminou, ou a gravação falhou: a linha volta a ser situada pelo que ela é. */
  drop: (id: string) => void;
} {
  const [leaving, setLeaving] = useState<Leaving<T>>({});
  const hold = useCallback((before: T) => setLeaving((current) => ({ ...current, [before.id]: { before, shown: false } })), []);
  const reveal = useCallback((id: string) => {
    setLeaving((current) => {
      const entry = current[id];
      return entry && !entry.shown ? { ...current, [id]: { ...entry, shown: true } } : current;
    });
  }, []);
  const drop = useCallback((id: string) => {
    setLeaving((current) => {
      if (!(id in current)) return current;
      const { [id]: _gone, ...others } = current;
      return others;
    });
  }, []);
  return { leaving, hold, reveal, drop };
}

/**
 * Quantas vezes cada linha foi refeita depois de uma gravação recusada. A chave da linha leva o número (`keyOf`), então só a
 * linha cujo gesto falhou volta ao lugar; as outras seguem a animação delas.
 */
export function useRowRetries(): { keyOf: (id: string) => string; retry: (id: string) => void; retries: Readonly<Record<string, number>> } {
  const [retries, setRetries] = useState<Readonly<Record<string, number>>>({});
  const retry = useCallback((id: string) => setRetries((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 })), []);
  const keyOf = useCallback((id: string) => `${id}:${retries[id] ?? 0}`, [retries]);
  return { keyOf, retry, retries };
}
