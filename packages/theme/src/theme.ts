import { oklchToCss } from "./oklch";
import {
  AGENT_KIND_HUE,
  type AgentKind,
  darkTokens,
  lightTokens,
  radii,
  type ColorTokens,
  type ThemeTokens,
} from "./tokens";

/** O tema com todas as cores ja no formato que o React Native aceita. */
export interface Theme {
  scheme: "light" | "dark";
  colors: ColorTokens;
  radii: typeof radii;
  /** Luminosidade e croma das cores de tag deste tema. */
  tag: ThemeTokens["tag"];
  /** Luminosidade e croma dos simbolos de tipo de agente deste tema. */
  kind: ThemeTokens["kind"];
}

function resolve(tokens: ThemeTokens, scheme: "light" | "dark"): Theme {
  const colors = {} as ColorTokens;
  for (const [name, value] of Object.entries(tokens.colors)) {
    colors[name as keyof ColorTokens] = oklchToCss(value);
  }
  return { scheme, colors, radii, tag: tokens.tag, kind: tokens.kind };
}

export const lightTheme: Theme = resolve(lightTokens, "light");
export const darkTheme: Theme = resolve(darkTokens, "dark");

/**
 * O tema para o esquema de cor informado. Aceita string solta porque as
 * plataformas discordam do que dizer quando nao ha preferencia: o React Native
 * responde `"unspecified"`, o browser responde `null`. Qualquer coisa que nao
 * seja `"dark"` cai no tema claro.
 */
export function themeFor(scheme: string | null | undefined): Theme {
  return scheme === "dark" ? darkTheme : lightTheme;
}

/**
 * Deriva um matiz (0-359) estavel a partir do nome da tag, para que a mesma tag
 * receba sempre a mesma cor em toda a aplicacao sem precisar persistir nada no
 * backend. O hash precisa ser identico no web e no mobile — por isso ele vive
 * aqui, e nao em cada app.
 */
export function hueForTag(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return hash % 360;
}

/** O matiz reservado ao tipo de agente; os tipos de pessoa nao tem cor. */
export function agentKindHue(kind: AgentKind): number {
  return AGENT_KIND_HUE[kind];
}

/** O fundo e a borda da capsula suave do simbolo de agente, em fracao da cor. */
export const AGENT_KIND_BACKGROUND_ALPHA = 0.14;
export const AGENT_KIND_BORDER_ALPHA = 0.24;
export const AGENT_KIND_CAPSULE_SIZE = 20;
export const AGENT_KIND_CAPSULE_RADIUS = 5;

export interface AgentKindColors {
  /** A cor solida do glifo, no matiz do tipo e na luz/croma do tema. */
  color: string;
  /** O fundo da capsula: a mesma cor, a 14%. */
  backgroundColor: string;
  /** A borda da capsula: a mesma cor, a 24%. */
  borderColor: string;
}

/**
 * As cores do simbolo de um tipo de agente. Os dez tipos dividem a luminosidade
 * e o croma do tema e variam so no matiz, como as tags — a diferenca e que so o
 * trabalho de agente recebe cor.
 */
export function agentKindColors(kind: AgentKind, theme: Theme): AgentKindColors {
  const { lightness, chroma } = theme.kind;
  const hue = agentKindHue(kind);
  return {
    color: oklchToCss({ lightness, chroma, hue, alpha: 1 }),
    backgroundColor: oklchToCss({ lightness, chroma, hue, alpha: AGENT_KIND_BACKGROUND_ALPHA }),
    borderColor: oklchToCss({ lightness, chroma, hue, alpha: AGENT_KIND_BORDER_ALPHA }),
  };
}

export interface TagColors {
  /** Cor solida do texto e dos indicadores. */
  color: string;
  /** Fundo suave do chip. */
  backgroundColor: string;
}

/**
 * Cores de um chip de tag: a luminosidade e o croma vem do tema (os mesmos dos
 * tokens de tipo de tarefa), so o matiz muda. Assim qualquer tag, mesmo com cor
 * sorteada por hash, continua harmonica com o resto da UI.
 */
export function tagColors(name: string, theme: Theme): TagColors {
  const { lightness, chroma } = theme.tag;
  const hue = hueForTag(name);
  return {
    color: oklchToCss({ lightness, chroma, hue, alpha: 1 }),
    backgroundColor: oklchToCss({ lightness, chroma, hue, alpha: 0.14 }),
  };
}
