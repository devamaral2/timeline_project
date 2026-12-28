"use client";

import { Bot, ChevronRight, FolderOpen, GitBranch, LogOut, Monitor, Moon, Plug, Sparkles, Sun, SunMoon, Vault } from "lucide-react";
import Link from "next/link";
import { COMPUTER_TEXTS } from "@/lib/computer/texts";
import { FOLDER_TEXTS } from "@/lib/machines/folder-texts";
import { REPOSITORIES_TEXTS } from "@/lib/external-repositories/texts";
import { agentsHref, modelSettingsHref } from "@/lib/agent-chat/model-settings";
import { AGENT_TEXTS } from "@/lib/person-agents/texts";
import { PROVIDERS_TEXTS } from "@/lib/providers/texts";
import { signOut, useCurrentUser } from "@/lib/session/use-session";
import { VAULT_TEXTS } from "@/lib/vault/texts";
import { ShareLinkSetting } from "./share-link-setting";
import styles from "./shell.module.css";
import type { ThemeChoice } from "./theme-choice";

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Escuro", icon: Moon },
  { value: "black", label: "Preto", icon: SunMoon },
];

/** A tela "Configurações" do painel: aparência, computador, abrir pasta, conexões, agentes, provedores, vault, repositórios e conta, as opções do antigo menu do cabeçalho. */
export function SettingsView({ theme, onThemeChange, onNavigate, onSignedOut }: { theme: ThemeChoice; onThemeChange: (theme: ThemeChoice) => void; onNavigate?: () => void; onSignedOut: () => void }) {
  const user = useCurrentUser();

  async function handleSignOut() {
    await signOut();
    onSignedOut();
  }

  return (
    <section className={styles.settingsView} aria-label="Configurações">
      <h2>Configurações</h2>
      <fieldset aria-label="Tema" className={styles.themeChoice}>
        {THEMES.map(({ value, label, icon: Icon }) => (
          <button key={value} type="button" aria-pressed={theme === value} onClick={() => onThemeChange(value)}>
            <Icon aria-hidden />
            {label}
          </button>
        ))}
      </fieldset>
      {user && !user.readOnly ? <ShareLinkSetting /> : null}
      {user && !user.readOnly ? (
        <Link href={`/${user.userId}/computador`} className={styles.settingsLink} onClick={onNavigate}>
          <Monitor aria-hidden />
          <span>{COMPUTER_TEXTS.title}<small>{COMPUTER_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={`/${user.userId}/pastas`} className={styles.settingsLink} onClick={onNavigate}>
          <FolderOpen aria-hidden />
          <span>{FOLDER_TEXTS.title}<small>{FOLDER_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={`/${user.userId}/conexoes`} className={styles.settingsLink} onClick={onNavigate}>
          <Plug aria-hidden />
          <span>Conexões<small>Contas ligadas no Composio para os agentes</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={agentsHref(user.userId)} className={styles.settingsLink} onClick={onNavigate}>
          <Bot aria-hidden />
          <span>{AGENT_TEXTS.title}<small>{AGENT_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={modelSettingsHref(user.userId)} className={styles.settingsLink} onClick={onNavigate}>
          <Sparkles aria-hidden />
          <span>{PROVIDERS_TEXTS.title}<small>{PROVIDERS_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={`/${user.userId}/vault`} className={styles.settingsLink} onClick={onNavigate}>
          <Vault aria-hidden />
          <span>{VAULT_TEXTS.title}<small>{VAULT_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && !user.readOnly ? (
        <Link href={`/${user.userId}/repositorios`} className={styles.settingsLink} onClick={onNavigate}>
          <GitBranch aria-hidden />
          <span>{REPOSITORIES_TEXTS.title}<small>{REPOSITORIES_TEXTS.settingsHint}</small></span>
          <ChevronRight aria-hidden />
        </Link>
      ) : null}
      {user && (
        <button type="button" onClick={() => void handleSignOut()}>
          <LogOut aria-hidden />
          Sair da conta
        </button>
      )}
    </section>
  );
}
