/**
 * Fixture do tema: cada token de cor de `packages/theme` (todos os que o pacote declara, não só os que o gerador do
 * Kotlin conhece) e o `--faint` escuro do web, em ARGB como o `Color.kt` os escreve. O teste do app compara o que o
 * Kotlin tem com isto, então um token novo ou um valor trocado no pacote sem `generate:theme` acende o teste do mobile.
 *
 * Traz também a paleta dos símbolos de tipo de agente: a luminosidade e o croma do tema e a cor resolvida de cada um
 * dos dez tipos, a mesma que o web pinta.
 */
import { agentKindColors, type AgentKind, darkTheme, lightTheme, type Theme } from "../../../packages/theme/src/index";
import { AGENT_KIND_HUE, darkTokens, lightTokens, type ThemeTokens } from "../../../packages/theme/src/tokens";
import { faintOf, toArgb } from "../generate-theme";

const kinds = Object.keys(AGENT_KIND_HUE) as AgentKind[];

function agentColors(theme: Theme): Record<string, string> {
  return Object.fromEntries(kinds.map((kind) => [kind, toArgb(agentKindColors(kind, theme).color)]));
}

function palette(tokens: ThemeTokens, mode: "light" | "dark") {
  const colors: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens.colors)) colors[name] = toArgb(value);
  colors.faint = toArgb(faintOf(mode));
  const theme = mode === "dark" ? darkTheme : lightTheme;
  return {
    colors,
    tagLightness: tokens.tag.lightness,
    tagChroma: tokens.tag.chroma,
    kindLightness: tokens.kind.lightness,
    kindChroma: tokens.kind.chroma,
    agentKinds: agentColors(theme),
  };
}

export function themeFixtures() {
  return { "theme-tokens": { dark: palette(darkTokens, "dark"), light: palette(lightTokens, "light") } };
}
