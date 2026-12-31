"use client";

import type { PersonChatCommandDto, ProjectDto } from "@repo/contracts";
import { useEffect, useState } from "react";
import { listProjects } from "@/lib/api/projects";
import { getChatCommands } from "@/lib/api/requests";

export interface AccountList<Item> {
  items: readonly Item[];
  /** `failed` só quando não há nada a mostrar: com uma lista já lida, a leitura que falhou não a tira. */
  status: "loading" | "ready" | "failed";
}

/** De onde uma lista vem e a última lida, guardada para a página inteira com a conta dela: outra conta na mesma aba nunca a recebe. */
interface AccountSource<Item> {
  read: () => Promise<readonly Item[]>;
  last: { user: string; items: readonly Item[] } | null;
}

const commandSource: AccountSource<PersonChatCommandDto> = { read: getChatCommands, last: null };
const projectSource: AccountSource<ProjectDto> = { read: listProjects, last: null };

/**
 * Uma lista curta da conta, lida de novo cada vez que `asking` liga: a skill que a pessoa acabou de ligar em Agentes já aparece ao
 * abrir a barra. Enquanto a leitura anda vale a anterior.
 */
function useAccountList<Item>(source: AccountSource<Item>, user: string | null, asking: boolean): AccountList<Item> {
  const [loaded, setLoaded] = useState(source.last);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!asking || !user) return;
    let live = true;
    setFailedFor(null);
    source.read().then(
      (items) => {
        source.last = { user, items };
        if (live) setLoaded(source.last);
      },
      () => {
        if (live) setFailedFor(user);
      },
    );
    return () => {
      live = false;
    };
  }, [source, user, asking]);
  if (user && loaded?.user === user) return { items: loaded.items, status: "ready" };
  return { items: [], status: user && failedFor === user ? "failed" : "loading" };
}

/**
 * Os comandos que a pessoa pode mandar como mensagem (ADR 0106): os da conversa e os das skills e dos MCPs dos agentes dela. Sem a
 * lista (a leitura falhou) a mensagem `/` vai do mesmo jeito, e o servidor diz o que ela vale.
 */
export function usePersonCommands(user: string | null, asking: boolean): AccountList<PersonChatCommandDto> {
  return useAccountList(commandSource, user, asking);
}

/** Os projetos da pessoa, para o `/projects`. */
export function useCommandProjects(user: string | null, asking: boolean): AccountList<ProjectDto> {
  return useAccountList(projectSource, user, asking);
}

/** So para os testes: esquece as listas lidas. */
export function resetPersonCommandsForTests(): void {
  commandSource.last = null;
  projectSource.last = null;
}
