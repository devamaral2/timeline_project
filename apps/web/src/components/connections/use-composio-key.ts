"use client";

import type { ProviderDto } from "@repo/contracts/providers";
import { useCallback, useEffect, useRef, useState } from "react";
import { deleteVaultKey, listVaultKeys, saveVaultKey } from "@/lib/api/vault";
import { COMPOSIO_SERVICE, pendingCheck, toolProviders } from "@/lib/providers/services";
import { saveFailure } from "@/lib/vault/save-failure";

/** De quanto em quanto se pergunta se o Composio aceitou a chave. */
const POLL_MS = 1000;

/** A chave do Composio da pessoa no vault: a situação, relida sozinha enquanto confere, e as formas de salvar e remover. */
export function useComposioKey(enabled: boolean) {
  const [provider, setProvider] = useState<ProviderDto | null>(null);
  const [canSave, setCanSave] = useState(true);
  const [failed, setFailed] = useState(false);
  const roundRef = useRef(0);

  const load = useCallback(async () => {
    const round = ++roundRef.current;
    try {
      const vault = await listVaultKeys();
      if (round !== roundRef.current) return;
      setCanSave(vault.ready);
      setProvider(toolProviders(vault.keys).find((entry) => entry.id === COMPOSIO_SERVICE) ?? null);
      setFailed(false);
    } catch {
      if (round === roundRef.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) void load();
    return () => {
      roundRef.current += 1;
    };
  }, [enabled, load]);

  const checking = provider !== null && pendingCheck([provider]);
  useEffect(() => {
    if (!checking) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [checking, load]);

  /** Devolve o que dizer quando não deu para salvar. */
  const save = useCallback(async (value: string): Promise<string | undefined> => {
    try {
      const entry = await saveVaultKey(COMPOSIO_SERVICE, value);
      // O que acabou de ser gravado vale mais que uma releitura começada antes.
      roundRef.current += 1;
      setProvider(toolProviders([entry])[0] ?? null);
      return undefined;
    } catch (error) {
      return saveFailure(error);
    }
  }, []);

  const remove = useCallback(async () => {
    await deleteVaultKey(COMPOSIO_SERVICE);
    roundRef.current += 1;
  }, []);

  return { provider, canSave, failed, load, save, remove };
}
