import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { MachineModelFailure, MachineModelReport, MachineModelSpec, MachineRequestToFulfil } from "@repo/contracts";
import { MACHINE_MODEL_ID_PATTERN, machineModelUrl, MAX_MACHINE_MODELS } from "@repo/contracts";
import { LOCAL_MODEL_CATALOG, localModelSpec } from "@repo/contracts/local-models";
import { DownloadError, downloadFile, type DownloadOptions, partOf, sizeOf } from "./download";
import { readJson, writePrivate } from "./files";
import { judgeFit, type Memory } from "./memory";

interface Entry {
  spec: MachineModelSpec;
  ready: boolean;
  /** A pessoa pediu e ainda nao acabou: um computador religado continua daqui. */
  wanted: boolean;
  downloaded: number;
  failure: MachineModelFailure | null;
}

export interface ModelLibraryOptions {
  folder: string;
  memory: () => Memory;
  /** Instala o `llama-server` se faltar. */
  prepareEngine: () => Promise<unknown>;
  /** O modelo que esta respondendo agora, pelo arquivo. */
  busy: () => string | null;
  /** Tira da memoria o modelo cujo arquivo vai sair. */
  unload: (file: string) => Promise<void>;
  /** Algo que a pessoa ve mudou; `false` quando foi so o progresso. */
  changed: (important: boolean) => void;
  download?: Partial<DownloadOptions>;
  urlOf?: (spec: MachineModelSpec) => string;
}

/**
 * Os modelos deste computador: os sugeridos, sempre listados com a medida de se cabem, e os que a pessoa trouxe do Ollama. Cada um tem a
 * sua pasta, com o que se sabe dele (`model.json`) e o arquivo, que so ganha o nome final depois de conferido. Um download por vez.
 */
export class ModelLibrary {
  private readonly entries = new Map<string, Entry>();
  private readonly queue: string[] = [];
  private current: { id: string; abort: AbortController; done: Promise<void> } | null = null;

  constructor(private readonly options: ModelLibraryOptions) {}

  async load(): Promise<void> {
    const { folder } = this.options;
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const { id } of LOCAL_MODEL_CATALOG) {
      const spec = localModelSpec(id);
      if (spec) this.entries.set(id, { spec, ready: false, wanted: false, downloaded: 0, failure: null });
    }
    for (const id of await readdir(folder)) {
      if (!MACHINE_MODEL_ID_PATTERN.test(id)) continue;
      const kept = await readJson<{ spec: MachineModelSpec; wanted: boolean }>(join(folder, id, "model.json"));
      if (kept?.spec.id !== id) continue;
      const ready = (await sizeOf(this.fileOf(id))) === kept.spec.bytes;
      this.entries.set(id, { spec: kept.spec, ready, wanted: !ready && kept.wanted, downloaded: await sizeOf(partOf(this.fileOf(id))), failure: null });
      if (!ready && kept.wanted) this.queue.push(id);
    }
    this.pump();
  }

  /** O modelo pronto para responder. */
  ready(id: string): { name: string; file: string } | null {
    const entry = this.entries.get(id);
    return entry?.ready ? { name: entry.spec.name, file: this.fileOf(id) } : null;
  }

  report(): MachineModelReport[] {
    const memory = this.options.memory();
    return [...this.entries.values()].slice(0, MAX_MACHINE_MODELS).map(({ spec, ready, wanted, downloaded, failure }) => ({
      id: spec.id, name: spec.name, company: spec.company, companyId: spec.companyId, bytes: spec.bytes,
      fit: judgeFit(spec.bytes, memory),
      state: ready ? "ready" : wanted ? "downloading" : "available",
      downloadedBytes: wanted ? Math.min(downloaded, spec.bytes) : null,
      failure,
    }));
  }

  /** Cumpre um pedido que a pessoa fez de longe. O resultado aparece no relato seguinte. */
  async fulfil({ modelId, action, model }: MachineRequestToFulfil): Promise<void> {
    // Sem dizer o arquivo, o pedido e de um modelo que este computador relatou: a lista daqui sabe qual e.
    const spec = model ?? this.entries.get(modelId)?.spec;
    if (action === "download" && spec) await this.want(spec);
    else if (action === "stop") await this.stop(modelId);
    else if (action === "delete") await this.remove(modelId);
    this.options.changed(true);
  }

  /** Para o que esta baixando sem esquecer: o programa vai fechar. */
  async close(): Promise<void> {
    this.queue.length = 0;
    this.current?.abort.abort();
    await this.current?.done;
  }

  private async want(spec: MachineModelSpec): Promise<void> {
    if (!MACHINE_MODEL_ID_PATTERN.test(spec.id)) return;
    const known = this.entries.get(spec.id);
    if (known?.ready || known?.wanted) return;
    // Outra revisao do mesmo modelo: o pedaco que ficou e de outro arquivo.
    if (known && known.spec.sha256 !== spec.sha256) await rm(this.folderOf(spec.id), { recursive: true, force: true });
    const entry: Entry = { spec, ready: false, wanted: false, downloaded: await sizeOf(partOf(this.fileOf(spec.id))), failure: null };
    this.entries.set(spec.id, entry);
    if (judgeFit(spec.bytes, this.options.memory()) === "no") {
      entry.failure = "does_not_fit";
      return;
    }
    entry.wanted = true;
    await this.keep(entry);
    this.queue.push(spec.id);
    this.pump();
  }

  private async stop(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry?.wanted) return;
    entry.wanted = false;
    await this.halt(id);
    await this.keep(entry);
  }

  private async remove(id: string): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    // Uma resposta no meio nunca e cortada por alguem que apaga o modelo.
    if (this.options.busy() === this.fileOf(id)) {
      entry.failure = "in_use";
      return;
    }
    const wasReady = entry.ready;
    entry.ready = false;
    entry.wanted = false;
    await this.halt(id);
    if (wasReady) await this.options.unload(this.fileOf(id));
    await rm(this.folderOf(id), { recursive: true, force: true });
    const suggested = localModelSpec(id);
    if (suggested) this.entries.set(id, { spec: suggested, ready: false, wanted: false, downloaded: 0, failure: null });
    else this.entries.delete(id);
  }

  private async halt(id: string): Promise<void> {
    const at = this.queue.indexOf(id);
    if (at >= 0) this.queue.splice(at, 1);
    if (this.current?.id !== id) return;
    this.current.abort.abort();
    await this.current.done;
  }

  private pump(): void {
    if (this.current) return;
    const id = this.queue.shift();
    const entry = id === undefined ? undefined : this.entries.get(id);
    if (!id || !entry) return;
    const abort = new AbortController();
    const done = this.fetch(entry, abort.signal).finally(() => {
      this.current = null;
      this.options.changed(true);
      this.pump();
    });
    this.current = { id, abort, done };
  }

  private async fetch(entry: Entry, signal: AbortSignal): Promise<void> {
    const { spec } = entry;
    try {
      await this.options.prepareEngine().catch((error: Error) => {
        console.error(`O llama-server não foi instalado: ${error.message}`);
        entry.failure = "needs_program";
        throw error;
      });
      await downloadFile({ url: this.options.urlOf?.(spec) ?? machineModelUrl(spec), path: this.fileOf(spec.id), bytes: spec.bytes, sha256: spec.sha256 }, {
        ...this.options.download,
        signal,
        progress: (bytes) => {
          entry.downloaded = bytes;
          this.options.changed(false);
        },
      });
      entry.ready = true;
      entry.wanted = false;
    } catch (error) {
      // Parado pela pessoa ou pelo fim do programa: quem parou diz se o pedido continua valendo.
      if (signal.aborted) return;
      entry.wanted = false;
      entry.failure ??= error instanceof DownloadError && error.reason === "no_space" ? "no_space" : "failed";
      console.error(`O download de ${spec.id} não terminou: ${(error as Error).message}`);
    }
    await this.keep(entry);
  }

  private keep(entry: Entry): Promise<void> {
    return writePrivate(join(this.folderOf(entry.spec.id), "model.json"), { spec: entry.spec, wanted: entry.wanted });
  }

  private folderOf(id: string): string {
    return join(this.options.folder, id);
  }

  private fileOf(id: string): string {
    return join(this.folderOf(id), "model.gguf");
  }
}
