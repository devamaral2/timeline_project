"use client";

import type { ClaudeCommandDto, ModelSelection } from "@repo/contracts";
import { useEffect, useState } from "react";
import { getClaudeCommands } from "@/lib/api/requests";
import type { ChatAgent } from "./chat-mode-command";
import { isClaudeCode } from "./model-selection";
import type { ChatConversationRoute } from "./use-chat-session";

/** A API ja guarda a lista por cinco minutos; o web le de novo no mesmo ritmo (uma skill nova aparece sem recarregar). */
const COMMANDS_TTL_MS = 5 * 60 * 1000;
const NONE: readonly ClaudeCommandDto[] = [];

/** A lista e de uma conta: so o dono da maquina a ve, e outra conta na mesma aba nunca recebe a dele. */
let cached: { user: string; commands: readonly ClaudeCommandDto[]; at: number } | null = null;
let loading: { user: string; commands: Promise<readonly ClaudeCommandDto[]> } | null = null;

/** Os comandos `/` do Claude Code da assinatura (ADR 0037) da conta [user], uma leitura para a pagina inteira. */
export function loadClaudeCommands(user: string): Promise<readonly ClaudeCommandDto[]> {
  if (cached?.user === user && Date.now() - cached.at < COMMANDS_TTL_MS) return Promise.resolve(cached.commands);
  if (loading?.user === user) return loading.commands;
  const commands = getClaudeCommands()
    .then((list) => {
      cached = { user, commands: list, at: Date.now() };
      return list;
    })
    .finally(() => {
      if (loading?.commands === commands) loading = null;
    });
  loading = { user, commands };
  return commands;
}

/**
 * Os comandos do Claude Code da conta [userId] enquanto a escolha da conversa e a da assinatura (`active`); fora dela,
 * nenhum. A lista se le de novo a cada vez que a barra "/" abre (`asking`): passado o tempo do cache, uma skill nova
 * aparece, e uma falha (que deixa a lista vazia, com a mensagem `/` indo ao Claude Code do mesmo jeito) tenta de novo.
 */
export function useClaudeCommands(userId: string | null, active: boolean, asking: boolean): readonly ClaudeCommandDto[] {
  const [loaded, setLoaded] = useState<{ user: string; commands: readonly ClaudeCommandDto[] } | null>(() => cached);
  useEffect(() => {
    // A barra "/" que abre e o gatilho para ler de novo: a lista guardada torna isso barato.
    void asking;
    if (!active || !userId) return;
    let live = true;
    loadClaudeCommands(userId).then(
      (commands) => {
        if (live) setLoaded({ user: userId, commands });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [active, userId, asking]);
  return active && userId && loaded?.user === userId ? loaded.commands : NONE;
}

/**
 * A proxima mensagem roda pelo Claude Code da assinatura (ADR 0037), pela mesma regra do envio: a conversa do modo modelo
 * segue com o modelo que fixou, a do assistente segue nele fora de um modo, e qualquer outra rota (o Hermes, o assistente
 * no modo modelo) abre uma conversa nova com o seletor ([picked]). No modo Hermes, nunca.
 */
export function nextTurnIsClaudeCode(input: {
  agentMode: ChatAgent | null;
  route: ChatConversationRoute | null;
  conversationModel: ModelSelection | undefined;
  picked: ModelSelection | undefined;
}): boolean {
  const { agentMode, route, conversationModel, picked } = input;
  if (agentMode === "hermes") return false;
  if (route && route.mode === null && agentMode === null) return false;
  return isClaudeCode(route?.mode === "model" ? conversationModel : picked);
}

/** So para os testes: esquece a lista lida. */
export function resetClaudeCommandsForTests(): void {
  cached = null;
  loading = null;
}
