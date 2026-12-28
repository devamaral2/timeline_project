"use client";

import type { CreateCustomProviderInput, CustomProviderDto, UpdateCustomProviderInput } from "@repo/contracts/custom-providers";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadModelOptions } from "@/lib/agent-chat/model-selection-store";
import { createCustomProvider, listCustomProviders, removeCustomProvider, updateCustomProvider } from "@/lib/api/custom-providers";
import { saveVaultKey } from "@/lib/api/vault";
import { asProvider } from "@/lib/connections/custom-providers";
import { pendingCheck } from "@/lib/providers/services";
import { saveFailure } from "@/lib/vault/save-failure";

/** De quanto em quanto se pergunta se o provedor aceitou a chave. */
const POLL_MS = 1000;

/** O que o seletor de modelos do chat oferece por causa deles. */
const offered = (providers: readonly CustomProviderDto[]) =>
  JSON.stringify(providers.filter(({ connected }) => connected).map(({ id, name, models }) => [id, name, models]));

const byName = (left: CustomProviderDto, right: CustomProviderDto) => left.name.localeCompare(right.name, "pt-BR");

export type CustomProviders = ReturnType<typeof useCustomProviders>;

/** Os outros provedores da pessoa, relidos sozinhos enquanto uma chave confere. Não depende da chave do Composio. */
export function useCustomProviders(enabled: boolean) {
  const [providers, setProviders] = useState<CustomProviderDto[] | null>(null);
  const [canSave, setCanSave] = useState(true);
  const [failed, setFailed] = useState(false);
  const round = useRef(0);

  const load = useCallback(async () => {
    const mine = ++round.current;
    try {
      const listed = await listCustomProviders();
      if (mine !== round.current) return;
      setCanSave(listed.ready);
      setProviders(listed.providers);
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) void load();
    return () => {
      round.current += 1;
    };
  }, [enabled, load]);

  const checking = providers !== null && pendingCheck(providers.map(asProvider));
  useEffect(() => {
    if (!checking) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [checking, load]);

  // O que o chat oferece mudou depois da primeira leitura: uma chave foi aceita, ou o nome, os modelos ou o provedor mudaram.
  const inChat = providers && offered(providers);
  const before = useRef<string | null>(null);
  useEffect(() => {
    if (inChat === null) return;
    if (before.current !== null && before.current !== inChat) void loadModelOptions(true).catch(() => undefined);
    before.current = inChat;
  }, [inChat]);

  /** O que acabou de ser gravado vale mais que uma releitura começada antes. */
  const put = useCallback((saved: CustomProviderDto) => {
    round.current += 1;
    setProviders((current) => [...(current ?? []).filter(({ id }) => id !== saved.id), saved].sort(byName));
  }, []);

  /** Devolve o que dizer quando não deu para salvar. */
  const saveKey = useCallback(async (provider: CustomProviderDto, value: string): Promise<string | undefined> => {
    try {
      const { current, candidate } = await saveVaultKey(provider.id, value);
      put({ ...provider, current, candidate });
      return undefined;
    } catch (error) {
      return saveFailure(error);
    }
  }, [put]);

  const create = useCallback(async (input: CreateCustomProviderInput) => {
    const saved = await createCustomProvider(input);
    put(saved);
    return saved;
  }, [put]);

  const update = useCallback(async (id: string, input: UpdateCustomProviderInput) => put(await updateCustomProvider(id, input)), [put]);

  const remove = useCallback(async (id: string) => {
    await removeCustomProvider(id);
    round.current += 1;
    setProviders((current) => current?.filter((provider) => provider.id !== id) ?? null);
  }, []);

  return { providers, canSave, failed, load, saveKey, create, update, remove };
}
