"use client";

import { LogOut, Moon, Sun, SunMoon } from "lucide-react";
import { signOut, useCurrentUser } from "@/lib/session/use-session";
import { ShareLinkSetting } from "./share-link-setting";
import styles from "./shell.module.css";
import type { ThemeChoice } from "./theme-choice";
import { WhatsAppBridgeSetting } from "./whatsapp-bridge-setting";

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Claro", icon: Sun },
  { value: "dark", label: "Escuro", icon: Moon },
  { value: "black", label: "Preto", icon: SunMoon },
];

/** A tela "Configurações" do painel: aparência e conta, as opções do antigo menu do cabeçalho. */
export function SettingsView({ theme, onThemeChange, onSignedOut }: { theme: ThemeChoice; onThemeChange: (theme: ThemeChoice) => void; onSignedOut: () => void }) {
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
      {user && !user.readOnly ? <WhatsAppBridgeSetting /> : null}
      {user && (
        <button type="button" onClick={() => void handleSignOut()}>
          <LogOut aria-hidden />
          Sair da conta
        </button>
      )}
    </section>
  );
}
