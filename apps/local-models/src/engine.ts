import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, constants, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { downloadFile, type DownloadOptions } from "./download";

const run = promisify(execFile);

/**
 * O `llama-server` que roda os modelos: o pacote oficial do llama.cpp, na mesma versao e com os mesmos resumos do app Candeia
 * (`llamainstall.cpp`). Quem o instala e quem mandou instalar este programa.
 */
export interface EnginePackage {
  tag: string;
  variant: "cpu" | "vulkan";
  file: string;
  bytes: number;
  sha256: string;
}

export const ENGINE_PACKAGES: readonly EnginePackage[] = [
  { tag: "b13368", variant: "cpu", file: "llama-b13368-bin-ubuntu-x64.tar.gz", bytes: 24_501_903, sha256: "20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83" },
  { tag: "b13368", variant: "vulkan", file: "llama-b13368-bin-ubuntu-vulkan-x64.tar.gz", bytes: 29_003_767, sha256: "cf3808175fe69d93f2b5283a9585638603cb61a7b4e6bb7e03fc2f8994ebddd5" },
];

const LIBRARY_FOLDERS = ["/usr/lib/x86_64-linux-gnu", "/usr/lib64", "/usr/lib", "/lib/x86_64-linux-gnu", "/lib64"];
const exists = (path: string, mode = constants.F_OK): Promise<boolean> => access(path, mode).then(() => true, () => false);

/** Placa da AMD ou da NVIDIA com o carregador do Vulkan no sistema: o pacote que a usa. Nos outros, o do processador. */
export async function chooseVariant(drm = "/sys/class/drm", libraries: readonly string[] = LIBRARY_FOLDERS): Promise<EnginePackage["variant"]> {
  const cards = (await readdir(drm).catch(() => [])).filter((name) => /^card\d+$/.test(name));
  const vendors = await Promise.all(cards.map((card) => readFile(join(drm, card, "device/vendor"), "utf8").catch(() => "")));
  if (!vendors.some((vendor) => ["0x1002", "0x10de"].includes(vendor.trim().toLowerCase()))) return "cpu";
  const loaders = await Promise.all(libraries.map((folder) => exists(join(folder, "libvulkan.so.1"))));
  return loaders.includes(true) ? "vulkan" : "cpu";
}

export class Engine {
  private installing: Promise<string> | null = null;

  constructor(
    private readonly folder: string,
    private readonly options: { packages?: readonly EnginePackage[]; variant?: EnginePackage["variant"]; urlOf?: (item: EnginePackage) => string; download?: Partial<DownloadOptions> } = {},
  ) {}

  /** O caminho do `llama-server`, instalado agora se ainda nao estiver. Duas chamadas juntas esperam a mesma instalacao. */
  program(): Promise<string> {
    this.installing ??= this.install().finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  private async install(): Promise<string> {
    if (process.arch !== "x64" || process.platform !== "linux") throw new Error("unsupported computer");
    const variant = this.options.variant ?? (await chooseVariant());
    const chosen = (this.options.packages ?? ENGINE_PACKAGES).find((item) => item.variant === variant);
    if (!chosen) throw new Error("no package for this computer");
    const home = join(this.folder, `${chosen.tag}-${chosen.variant}`);
    const program = join(home, `llama-${chosen.tag}`, "llama-server");
    // A pasta so ganha este nome por uma troca, depois de aberta inteira: se o programa esta nela, ela esta completa.
    if (await exists(program, constants.X_OK)) return program;

    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    const archive = join(this.folder, chosen.file);
    const url = this.options.urlOf?.(chosen) ?? `https://github.com/ggml-org/llama.cpp/releases/download/${chosen.tag}/${chosen.file}`;
    await downloadFile({ url, path: archive, bytes: chosen.bytes, sha256: chosen.sha256 }, { signal: new AbortController().signal, ...this.options.download });
    const staging = join(this.folder, `.new-${randomUUID()}`);
    try {
      await mkdir(staging, { mode: 0o700 });
      await run("tar", ["-xzf", archive, "-C", staging, "--no-same-owner"]);
      await access(join(staging, `llama-${chosen.tag}`, "llama-server"), constants.X_OK);
      await rm(home, { recursive: true, force: true });
      await rename(staging, home);
      await writeFile(join(home, "sha256"), `${chosen.sha256}\n`);
    } finally {
      await rm(staging, { recursive: true, force: true });
      await rm(archive, { force: true });
    }
    // Os pacotes de uma versao anterior do programa.
    for (const name of await readdir(this.folder)) if (join(this.folder, name) !== home) await rm(join(this.folder, name), { recursive: true, force: true });
    return program;
  }
}
