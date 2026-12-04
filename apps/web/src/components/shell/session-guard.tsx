"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { loginPathFor } from "@/lib/session/login-destination";
import { useSessionState } from "@/lib/session/use-session";

/**
 * A guarda das rotas do usuario: sem sessao, a tela de login, e depois de entrar o usuario volta para onde queria.
 * Quem saiu da conta pelo botao vai ao login sem destino. A guarda so decide depois de o servidor responder
 * (`ready`), para nao mandar ao login quem apenas esperou meio segundo.
 */
export function SessionGuard() {
  const { user, ready, ended } = useSessionState();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!ready || user) return;
    if (ended === "signed_out") {
      router.replace("/");
      return;
    }
    router.replace(loginPathFor(`${pathname}${window.location.search}`, ended === "expired"));
  }, [ready, user, ended, pathname, router]);

  return null;
}
