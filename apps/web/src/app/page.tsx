"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import styles from "@/components/auth/login.module.css";
import { destinationAfterLogin, sessionEndedNotice } from "@/lib/session/login-destination";
import { useSessionState } from "@/lib/session/use-session";

export default function TimelinePage() {
  const { user, ready } = useSessionState();
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);

  // O endereco so e lido depois de montar: numa navegacao do cliente ele ainda nao mudou durante a renderizacao.
  useEffect(() => {
    setNotice(sessionEndedNotice(window.location.search));
  }, []);

  useEffect(() => {
    if (user) {
      router.replace(destinationAfterLogin(window.location.search, user.userId));
    }
  }, [user, router]);

  // Antes de o servidor responder, nem o formulario: quem ja tem sessao veria
  // a tela de login piscar antes do redirecionamento.
  if (user || !ready) {
    return null;
  }

  return (
    <div className={styles.screen}>
      <main className={styles.frame}>
        <section className={styles.brand} aria-label="Agente pessoal">
          <h1>Agente pessoal</h1>
          <p>
            Sua vida organizada.
            <br />
            Sua mente em equilíbrio.
          </p>
        </section>
        <section className={styles.access} aria-label="Entrar na conta">
          {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
          <LoginForm />
        </section>
      </main>
    </div>
  );
}
