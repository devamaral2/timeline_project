import { useSyncExternalStore } from "react";

/**
 * Um valor pequeno que mora no `localStorage` e que várias telas leem ao mesmo tempo (`useSyncExternalStore`): quem
 * grava avisa as outras do mesmo navegador (a assinatura) e as outras abas (o sinal `storage` do navegador). Sem armazenamento
 * (modo privado cheio, servidor), o valor vale até recarregar e a leitura devolve o `fallback`.
 */
export interface StorageStore<T> {
  read: () => T;
  write: (next: T) => void;
  reset: () => void;
  use: () => T;
}

export function createStorageStore<T>(key: string, fallback: T, parse: (raw: unknown) => T): StorageStore<T> {
  const listeners = new Set<() => void>();
  let cache: { raw: string | null; value: T } = { raw: null, value: fallback };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  function read(): T {
    if (typeof window === "undefined") return cache.value;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      return cache.value;
    }
    if (raw === cache.raw && (raw !== null || cache.value === fallback)) return cache.value;
    let value = fallback;
    if (raw !== null) {
      try {
        value = parse(JSON.parse(raw));
      } catch {
        value = fallback;
      }
    }
    cache = { raw, value };
    return value;
  }

  function write(next: T): void {
    const raw = JSON.stringify(next);
    try {
      window.localStorage.setItem(key, raw);
    } catch {
      // Sem armazenamento: o valor volta ao padrão na próxima leitura.
    }
    cache = { raw, value: next };
    notify();
  }

  function reset(): void {
    cache = { raw: null, value: fallback };
    try {
      window.localStorage.removeItem(key);
    } catch {
      // nada a limpar
    }
    notify();
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }

  return { read, write, reset, use: () => useSyncExternalStore(subscribe, read, () => fallback) };
}
