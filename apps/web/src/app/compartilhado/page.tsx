"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "@/components/auth/login.module.css";
import { refreshSession } from "@/lib/session/refresh-session";

type State = { kind: "opening" } | { kind: "signed-in"; userId: string } | { kind: "invalid" } | { kind: "unavailable" };

const messages = {
  opening: "Abrindo a agenda…",
  invalid: "Este link não vale mais. Peça um novo a quem o enviou.",
  unavailable: "Não foi possível abrir o link agora. Tente novamente.",
} as const;

/**
 * Onde o link da agenda abre (ADR 0027): lê o segredo do fragmento, troca-o pelo cookie do visitante e leva à
 * agenda. Quem já está numa conta continua nela.
 */
export default function SharedLinkPage() {
  const [state, setState] = useState<State>({ kind: "opening" });

  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (!token) {
      setState({ kind: "invalid" });
      return;
    }
    void open(token).then((next) => {
      if (next.kind !== "visitor") {
        setState(next);
        return;
      }
      // Carga completa: nenhuma tela fica com o que leu antes de o cookie existir. O `replace` tira o segredo do
      // histórico do navegador.
      window.location.replace(`/${next.userId}`);
    });
  }, []);

  return (
    <div className={styles.screen}>
      <main className={styles.frame}>
        <section className={styles.brand} aria-label="Agenda compartilhada">
          <h1>Agenda compartilhada</h1>
          {state.kind === "signed-in" ? (
            <p>
              Você já está na sua conta. Para ver a agenda de outra pessoa, saia da conta e abra o link de novo.
              <br />
              <Link href={`/${state.userId}`}>Ir para a minha agenda</Link>
            </p>
          ) : (
            <p role="status">{messages[state.kind]}</p>
          )}
        </section>
      </main>
    </div>
  );
}

async function open(token: string): Promise<State | { kind: "visitor"; userId: string }> {
  try {
    // Pergunta a sessão antes: um refresh vencido é limpo aqui e não barra o visitante.
    let current = await fetch("/api/session", { cache: "no-store" });
    if (current.status === 401 && (await refreshSession())) current = await fetch("/api/session", { cache: "no-store" });
    if (current.ok) {
      const user = (await current.json()) as { userId: string; readOnly?: boolean };
      if (!user.readOnly) return { kind: "signed-in", userId: user.userId };
    }
    const response = await fetch("/api/session/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (response.ok) return { kind: "visitor", userId: ((await response.json()) as { userId: string }).userId };
    return { kind: response.status === 401 || response.status === 400 ? "invalid" : "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
