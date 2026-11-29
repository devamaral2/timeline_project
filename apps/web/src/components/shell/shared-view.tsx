"use client";

import { Eye } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { leaveSharedView, useCurrentUser } from "@/lib/session/use-session";
import styles from "./shell.module.css";

/** As rotas de criação e de edição: o visitante volta para a tela de leitura correspondente. */
const WRITE_ROUTE = /\/(?:nova|editar)\/?$/;

/**
 * A faixa de quem visita pelo link da agenda: diz de quem é, que é só leitura, e deixa sair. Também tira o
 * visitante das rotas de criação e edição.
 */
export function SharedViewBanner() {
  const user = useCurrentUser();
  const pathname = usePathname();
  const router = useRouter();
  const visiting = user?.readOnly === true;
  const writing = visiting && WRITE_ROUTE.test(pathname ?? "");

  useEffect(() => {
    if (writing) router.replace(`/${user?.userId}`);
  }, [writing, router, user?.userId]);

  if (!user?.readOnly) return null;

  async function leave() {
    await leaveSharedView();
    window.location.assign("/");
  }

  return (
    <aside className={styles.sharedBanner} aria-label="Visualização por link">
      <Eye aria-hidden />
      <p>Agenda de {user.name} · somente leitura</p>
      <button type="button" onClick={() => void leave()}>Sair</button>
    </aside>
  );
}
