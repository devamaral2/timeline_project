/**
 * Leva os desenhos do web (`apps/web/src/components/marks`) para o app Android. Os ícones dos agentes viram traços em
 * Kotlin, desenhados pelo `SvgIcon`. Os logos têm gradientes, máscaras e imagens que o Compose não lê, então viram PNG:
 * o de uma cor só é pintado na tela com a cor do texto; os demais têm uma versão por tema.
 *
 * `pnpm --filter @repo/mobile run generate:marks`. Os testes do app conferem, pelo resumo, que nada mudou no web depois.
 */
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { darkTokens, lightTokens } from "../../packages/theme/src/tokens";
import { oklchToCss } from "../../packages/theme/src/oklch";
import { AGENT_ICON_BODIES, BRAND_MARK_BODIES, marksSourceHash } from "./marks-source";

/** O `sharp` é do app: o raiz do repositório não o tem. */
const sharp = createRequire(new URL("../../apps/mobile/package.json", import.meta.url))("sharp") as typeof import("sharp").default;

/** 26 dp, o maior uso, na tela mais densa. */
const PIXELS = 108;
const PREFIX = "marca_";
const main = fileURLToPath(new URL("../../apps/mobile/app/src/main/", import.meta.url));
const drawables = resolve(main, "res/drawable-nodpi");
const kotlin = resolve(main, "java/app/braid/mobile/core/designsystem/Marks.kt");

/** Uma cor só: tudo o que pinta é o `currentColor`. */
function isMonochrome(body: string): boolean {
  if (/var\(|<image|<linearGradient|<mask/.test(body)) return false;
  return [...body.matchAll(/(?:fill|stroke|stop-color)="([^"]+)"/g)].every(([, paint]) => paint === "currentColor" || paint === "none");
}

async function render(body: string, viewBox: string, color: string, dark: boolean): Promise<Buffer> {
  const resolved = body
    .replaceAll("__ID", "")
    .replace(/var\(--marca-escura,\s*([^)]+)\)/g, dark ? "currentColor" : "$1")
    // O filtro do escuro é um inversor, aplicado abaixo nos pontos.
    .replace(/filter:var\(--marca-filtro,\s*none\);?/g, "");
  const [, , width, height] = viewBox.split(/\s+/).map(Number);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${viewBox}" width="${PIXELS}" height="${PIXELS}" color="${color}">${resolved}</svg>`;
  if (!width || !height) throw new Error(`viewBox inesperado: ${viewBox}`);
  const image = sharp(Buffer.from(svg), { density: 72 });
  const inverted = dark && body.includes("--marca-filtro") ? image.negate({ alpha: false }) : image;
  return inverted.png({ compressionLevel: 9 }).toBuffer();
}

async function brandMarks(): Promise<string[]> {
  mkdirSync(drawables, { recursive: true });
  for (const file of readdirSync(drawables)) if (file.startsWith(PREFIX)) rmSync(resolve(drawables, file));
  const lightText = oklchToCss(lightTokens.colors.foreground);
  const darkText = oklchToCss(darkTokens.colors.foreground);
  const entries: string[] = [];
  for (const [id, mark] of Object.entries(BRAND_MARK_BODIES)) {
    const { body, viewBox = "0 0 24 24" } = mark as { body: string; viewBox?: string };
    const name = `${PREFIX}${id.replace(/-/g, "_")}`;
    if (isMonochrome(body)) {
      writeFileSync(resolve(drawables, `${name}.png`), await render(body, viewBox, "#000000", false));
      entries.push(`"${id}" to BrandArt(R.drawable.${name}, R.drawable.${name}, tinted = true),`);
      continue;
    }
    const light = await render(body, viewBox, lightText, false);
    const dark = await render(body, viewBox, darkText, true);
    writeFileSync(resolve(drawables, `${name}.png`), light);
    if (!light.equals(dark)) writeFileSync(resolve(drawables, `${name}_escuro.png`), dark);
    entries.push(`"${id}" to BrandArt(R.drawable.${name}, R.drawable.${light.equals(dark) ? name : `${name}_escuro`}),`);
  }
  return entries;
}

const attributesOf = (source: string) => Object.fromEntries([...source.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));

function part(tag: string, attributes: Record<string, string>): string {
  const number = (name: string) => `${Number(attributes[name] ?? 0)}f`;
  if (tag === "path") return `SvgPart("${attributes.d}")`;
  if (tag === "circle") return `SvgPart(svgCircle(${number("cx")}, ${number("cy")}, ${number("r")}))`;
  if (tag === "rect") return `SvgPart(svgRect(${number("x")}, ${number("y")}, ${number("width")}, ${number("height")}, ${number("rx")}))`;
  throw new Error(`Elemento de ícone não desenhado: ${tag}`);
}

function agentIcons(): string[] {
  return Object.entries(AGENT_ICON_BODIES).map(([id, body]) => {
    const parts = [...body.matchAll(/<(\w+)((?:\s+[\w-]+="[^"]*")*)\s*>/g)].map(([, tag, source]) => part(tag ?? "", attributesOf(source ?? "")));
    if (parts.length === 0) throw new Error(`Ícone vazio: ${id}`);
    return `"${id}" to\n            listOf(\n${parts.map((item) => `                ${item},`).join("\n")}\n            ),`;
  });
}

async function run(): Promise<void> {
  const brands = await brandMarks();
  writeFileSync(
    kotlin,
    `// GERADO por scripts/mobile/generate-marks.ts — não edite
package app.braid.mobile.core.designsystem

import androidx.annotation.DrawableRes
import app.braid.mobile.R

/** O resumo dos desenhos do web de que este arquivo e os PNG \`${PREFIX}*\` saíram. */
const val MARKS_SOURCE = "${marksSourceHash()}"

/** Um logo: o de cada tema e, o de uma cor só ([tinted]), pintado com a cor do texto. */
class BrandArt(
    @DrawableRes val light: Int,
    @DrawableRes val dark: Int,
    val tinted: Boolean = false,
)

val BRAND_ART: Map<String, BrandArt> =
    mapOf(
${brands.map((entry) => `        ${entry}`).join("\n")}
    )

/** Os ícones dos agentes, da Conversa e do Roteador: traços num quadro de 24. */
val AGENT_ICONS: Map<String, List<SvgPart>> =
    mapOf(
${agentIcons().map((entry) => `        ${entry}`).join("\n")}
    )
`,
  );
}

run().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
