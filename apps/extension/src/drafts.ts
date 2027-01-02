import type { Draft } from "./draft";

/**
 * O que foi escrito na aba. Ela some quando a pessoa clica fora; o rascunho fica até a página mudar de endereço, a guia
 * fechar ou o navegador fechar. Depois de guardar ele também fica: guardar de novo não desfaz o que foi editado.
 */
const keyOf = (tabId: number) => `draft:${tabId}`;

export async function readDraft(tabId: number, tabUrl: string): Promise<Draft | null> {
  const key = keyOf(tabId);
  const draft = (await chrome.storage.session.get(key))[key] as Draft | undefined;
  return draft?.tabUrl === tabUrl ? draft : null;
}

export async function writeDraft(tabId: number, draft: Draft): Promise<void> {
  await chrome.storage.session.set({ [keyOf(tabId)]: draft });
}

export async function dropDraft(tabId: number): Promise<void> {
  await chrome.storage.session.remove(keyOf(tabId));
}
