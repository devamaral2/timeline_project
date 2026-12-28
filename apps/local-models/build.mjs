// Monta o que o web serve em /local-models: o programa num arquivo so e o instalador, com a versao do Node e o resumo do
// programa escritos dentro dele (um arquivo cortado no caminho nao e instalado).
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL(".", import.meta.url));
const { version } = JSON.parse(await readFile(`${root}package.json`, "utf8"));

await rm(`${root}dist`, { recursive: true, force: true });
await mkdir(`${root}dist`, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  outfile: "dist/candeia-modelos.cjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  minifySyntax: true,
  minifyWhitespace: true,
  define: { __VERSION__: JSON.stringify(version) },
  logLevel: "warning",
});
const program = await readFile(`${root}dist/candeia-modelos.cjs`);
const installer = await readFile(`${root}install.sh`, "utf8");
await writeFile(`${root}dist/install.sh`, installer.replace("@PROGRAM_SHA256@", createHash("sha256").update(program).digest("hex")), { mode: 0o755 });
