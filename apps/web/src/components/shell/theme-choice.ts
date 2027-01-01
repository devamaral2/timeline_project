/** Os três temas que a pessoa pode fixar: Névoa (`light`), Noite (`dark`) e Preto (`black`), o escuro de fundo puro. */
const THEME_CHOICES = ["light", "dark", "black"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const isThemeChoice = (value: string): value is ThemeChoice => (THEME_CHOICES as readonly string[]).includes(value);

export const THEME_STORAGE_KEY = "braid-theme";

/** O tema que o <html> mostra agora (o script do layout raiz já o resolveu: escolha salva ou sistema). */
export function themeOf(root: HTMLElement): ThemeChoice {
  if (root.classList.contains("black")) return "black";
  return root.classList.contains("dark") ? "dark" : "light";
}

/** O Preto é uma Noite de fundo puro: leva `dark` e `black`, para tudo o que segue `.dark` continuar valendo. */
export function applyTheme(root: HTMLElement, theme: ThemeChoice): void {
  root.classList.toggle("dark", theme !== "light");
  root.classList.toggle("black", theme === "black");
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
}
