"use client";

import type { ClaudeCommandDto } from "@repo/contracts";
import { useEffect, useState } from "react";
import { getClaudeCommands } from "@/lib/api/requests";

/** A API ja guarda a lista por cinco minutos; o web le de novo no mesmo ritmo (uma skill nova aparece sem recarregar). */
const COMMANDS_TTL_MS = 5 * 60 * 1000;
const NONE: readonly ClaudeCommandDto[] = [];

let cached: { commands: readonly ClaudeCommandDto[]; at: number } | null = null;
let loading: Promise<readonly ClaudeCommandDto[]> | null = null;

/** Os comandos `/` do Claude Code da assinatura (ADR 0037), uma leitura para a pagina inteira. */
export function loadClaudeCommands(): Promise<readonly ClaudeCommandDto[]> {
  if (cached && Date.now() - cached.at < COMMANDS_TTL_MS) return Promise.resolve(cached.commands);
  loading ??= getClaudeCommands()
    .then((commands) => {
      cached = { commands, at: Date.now() };
      return commands;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * Os comandos do Claude Code enquanto a escolha da conversa e a da assinatura (`active`); fora dela, nenhum. Uma
 * falha ao ler deixa a lista vazia: a mensagem com `/` continua indo ao Claude Code, so sem a lista.
 */
export function useClaudeCommands(active: boolean): readonly ClaudeCommandDto[] {
  const [commands, setCommands] = useState<readonly ClaudeCommandDto[]>(() => cached?.commands ?? NONE);
  useEffect(() => {
    if (!active) return;
    let live = true;
    loadClaudeCommands().then(
      (next) => {
        if (live) setCommands(next);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [active]);
  return active ? commands : NONE;
}

/** So para os testes: esquece a lista lida. */
export function resetClaudeCommandsForTests(): void {
  cached = null;
  loading = null;
}
