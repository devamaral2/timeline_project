"use client";

import { useSyncExternalStore } from "react";

/**
 * Se quem esta olhando e um visitante do link da agenda (ADR 0027). Vive fora de `use-session` para as linhas e
 * secoes saberem disso sem perguntar a sessao ao servidor. Esconder a acao e so apresentacao: quem recusa a
 * escrita e o servidor.
 */
let readOnly = false;
const listeners = new Set<() => void>();

export function setReadOnly(next: boolean): void {
  if (next === readOnly) return;
  readOnly = next;
  for (const listener of listeners) listener();
}

export function isReadOnly(): boolean {
  return readOnly;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useReadOnly(): boolean {
  return useSyncExternalStore(subscribe, isReadOnly, () => false);
}
