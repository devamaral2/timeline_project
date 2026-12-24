import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { blackTheme, darkTheme, lightTheme, type Theme } from "../../packages/theme/src/theme";
import { type ColorTokens, radii } from "../../packages/theme/src/tokens";

/**
 * Escreve a paleta e os raios de `packages/theme/src/tokens.ts` no app desktop
 * (`apps/desktop/src/braidtokens.h`), que os usa quando a area de trabalho nao tem paleta propria
 * (Linux Mint). Com `--check`, so confere que o arquivo esta em dia (o teste de `packages/theme` roda assim).
 */

const COMMAND = "pnpm generate:desktop-tokens";

export const generatedDesktopTokensPath = resolve(
  fileURLToPath(new URL("../../apps/desktop/src/braidtokens.h", import.meta.url)),
);

/** `#rrggbb` ou `rgb(r, g, b)` → `0xffrrggbb`, o `QRgb` do Qt. */
function qrgb(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex) return `0xff${hex.toLowerCase()}`;
  const channels = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color)?.slice(1);
  if (!channels) throw new Error(`cor sem conversão para QRgb: ${color}`);
  return `0xff${channels.map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;
}

const names = Object.keys(lightTheme.colors) as (keyof ColorTokens)[];

function palette(constant: string, theme: Theme): string {
  const values = names.map((name) => `    ${qrgb(theme.colors[name])}, // ${name}`).join("\n");
  return `inline constexpr Palette ${constant}{\n${values}\n};`;
}

export function renderDesktopTokens(): string {
  return `// GERADO por scripts/theme/generate-desktop-tokens.ts — não edite; rode \`${COMMAND}\`.
// A fonte da verdade está em packages/theme/src/tokens.ts.
#pragma once

#include <QRgb>

namespace BraidTokens {

struct Palette {
${names.map((name) => `    QRgb ${name};`).join("\n")}
};

// Névoa, the light theme.
${palette("kLight", lightTheme)}

// Noite, the dark theme.
${palette("kDark", darkTheme)}

// Preto, the dark theme on pure black.
${palette("kBlack", blackTheme)}

inline constexpr int kRadiusXs = ${radii.xs};
inline constexpr int kRadiusSm = ${radii.sm};
inline constexpr int kRadiusMd = ${radii.md};
inline constexpr int kRadiusLg = ${radii.lg};
inline constexpr int kRadiusXl = ${radii.xl};

} // namespace BraidTokens
`;
}

export function generateDesktopTokens(): void {
  writeFileSync(generatedDesktopTokensPath, renderDesktopTokens(), "utf8");
}

export function checkDesktopTokens(): void {
  let actual = "";
  try {
    actual = readFileSync(generatedDesktopTokensPath, "utf8");
  } catch {}
  if (actual !== renderDesktopTokens())
    throw new Error(`${generatedDesktopTokensPath} está desatualizado; rode ${COMMAND}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  if (process.argv.includes("--check")) {
    checkDesktopTokens();
    console.log("Tokens do desktop em dia");
  } else {
    generateDesktopTokens();
    console.log(`Gerado ${generatedDesktopTokensPath}`);
  }
}
