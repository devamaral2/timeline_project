"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ExecutionDrawer } from "./execution-drawer";
import { NotificationHost } from "./notification-host";
import { MobileNavigation } from "./mobile-navigation";
import { NavigationMotion } from "./navigation-motion";
import { PullToRefresh } from "./pull-to-refresh";
import { useReadOnly } from "@/lib/session/read-only-store";
import { SharedViewBanner } from "./shared-view";
import styles from "./shell.module.css";
import { applyTheme, themeOf, type ThemeChoice } from "./theme-choice";

/**
 * As telas com a gaveta Em andamento sobre a barra inferior: as abas de seção (Painel, Tarefas, Agenda e Artefatos) e a lista
 * de Execuções, que também guarda a barra; o detalhe, a edição e a criação não.
 */
function showsExecutionDrawer(pathname: string | null, userId: string | undefined): boolean {
  if (!userId || !pathname) return false;
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  return path === `/${userId}` || path === `/${userId}/painel` || path === `/${userId}/tarefas` || path === `/${userId}/notas` || path === `/${userId}/execucoes`;
}

export function AppShell({
  children,
  live,
  userId,
}: {
  children: ReactNode;
  live?: boolean;
  userId?: string;
}) {
  const [theme, setTheme] = useState<ThemeChoice>("light");
  // O painel "Buscar e criar" mora na navegação; a gaveta de execução sai de
  // vista enquanto ele está aberto.
  const [hubOpen, setHubOpen] = useState(false);
  // O menu da seção (filtros e modos) sobe da barra por cima dela, e a gaveta de execução sai de vista com ele.
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const readOnly = useReadOnly();

  // O tema ja chega resolvido no <html> pelo script do layout raiz (sistema ou
  // escolha salva); aqui so se le e, ao escolher, se fixa a escolha.
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(themeOf(root));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  function chooseTheme(next: ThemeChoice) {
    applyTheme(document.documentElement, next);
  }

  return (
    <div className={`${styles.shell} ${theme !== "light" ? styles.dark : ""}`}>
      <NavigationMotion />
      <PullToRefresh />
      <a href="#conteudo" className={styles.skipLink}>Pular para o conteúdo</a>
      {/* Sem cabeçalho: a barra inferior e o chat levam tudo. O sino fica montado só para entregar os avisos. */}
      <NotificationHost live={live ?? false} userId={userId} />
      <SharedViewBanner />
      {children}
      <MobileNavigation userId={userId} onHubOpenChange={setHubOpen} onMenuOpenChange={setMenuOpen} theme={theme} onThemeChange={chooseTheme} />
      {/* Depois da barra no DOM, para ficar por cima do degradê que apaga o conteúdo atrás dela. */}
      {userId && !readOnly ? <ExecutionDrawer active={showsExecutionDrawer(pathname, userId)} covered={hubOpen || menuOpen} /> : null}
    </div>
  );
}
