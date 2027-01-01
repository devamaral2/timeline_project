import {
  MAX_MACHINE_MODEL_BYTES, MAX_OLLAMA_RESULTS, MAX_OLLAMA_TAGS, OLLAMA_ERROR_MESSAGES, OLLAMA_NAME_PATTERN, OLLAMA_TAG_PATTERN, type OllamaErrorCode,
  type OllamaModelDto, type OllamaModelRef,
} from "@repo/contracts";

/** Uma recusa da biblioteca do Ollama, com o `code` que as telas traduzem. */
export class OllamaLibraryError extends Error {
  constructor(readonly code: OllamaErrorCode) {
    super(OLLAMA_ERROR_MESSAGES[code]);
    this.name = "OllamaLibraryError";
  }
}

export interface OllamaTag {
  tag: string;
  /** O tamanho anunciado na pagina, arredondado. */
  bytes: number;
}

/** O arquivo de um modelo, como o registro do Ollama o descreve. */
export interface OllamaFile {
  bytes: number;
  sha256: string;
}

export interface OllamaLibraryGateway {
  search(query: string): Promise<OllamaModelDto[]>;
  tags(name: string): Promise<OllamaTag[]>;
  file(ref: OllamaModelRef): Promise<OllamaFile>;
}

const SITE = "https://ollama.com";
const REGISTRY = "https://registry.ollama.ai";
const TIMEOUT_MS = 8_000;
/** A maior pagina de versoes conhecida tem 300 KB. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_ENTRIES = 200;
const MANIFEST_TYPE = "application/vnd.docker.distribution.manifest.v2+json";
const MODEL_LAYER = "application/vnd.ollama.image.model";
/** Um modelo que so completa outro (LoRA) nao roda sozinho. */
const ADAPTER_LAYER = "application/vnd.ollama.image.adapter";

const unavailable = () => new OllamaLibraryError("ollama_unavailable");

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plainText = (html: string): string =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|([a-z]+));/gi, (whole, decimal?: string, hex?: string, named?: string) => {
      if (named) return ENTITIES[named.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\s+/g, " ")
    .trim();

/** Os links da pagina, com o caminho sem o `library/` dos modelos oficiais. */
const links = (html: string): { path: string; content: string }[] =>
  [...html.matchAll(/<a\s+href="\/(?:library\/)?([^"?#]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, path = "", content = ""]) => ({ path, content }));

/** "8b", "0.8b", "e4b", "8x7b", "740m": o tamanho de um modelo; as outras etiquetas dizem o que ele faz. */
const SIZE = /^e?\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?[kmbt]$/i;

/**
 * A pagina de busca. O Ollama nao tem uma API de busca, entao isto le o HTML pelo que menos muda: o total que a pagina declara, os
 * links dos modelos e o texto deles. Uma pagina que nao da para ler e `ollama_unavailable`, nunca "nenhum resultado".
 */
export function parseOllamaSearch(html: string): OllamaModelDto[] {
  const total = /data-result-count="(\d+)"/.exec(html)?.[1];
  if (total === undefined) throw unavailable();
  const found = links(html).filter(({ path, content }) => content.includes("<h2") && OLLAMA_NAME_PATTERN.test(path));
  if (Number(total) > 0 && found.length === 0) throw unavailable();
  return found
    .map(({ path, content }): OllamaModelDto => {
      const badges = [...content.matchAll(/<span[^>]*class="[^"]*\brounded-md\b[^"]*"[^>]*>([^<]*)<\/span>/g)].map((badge) => plainText(badge[1] ?? "")).filter(Boolean);
      const downloads = /title="([\d,]+) downloads?"/.exec(content)?.[1];
      return {
        name: path,
        description: plainText(/<p\b[^>]*>([\s\S]*?)<\/p>/.exec(content)?.[1] ?? "").slice(0, 400) || null,
        sizes: badges.filter((badge) => SIZE.test(badge)),
        capabilities: badges.filter((badge) => !SIZE.test(badge)).slice(0, 8),
        downloads: downloads ? Number(downloads.replaceAll(",", "")) : null,
      };
    })
    // Um modelo que so transforma texto em numeros nao conversa.
    .filter((model) => !model.capabilities.includes("embedding"))
    .slice(0, MAX_OLLAMA_RESULTS);
}

const UNITS: Record<string, number> = { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };

/** A pagina de versoes: as que tem um arquivo para baixar. Ficam de fora as so da nuvem (sem tamanho) e as feitas so para Mac (MLX). */
export function parseOllamaTags(html: string, name: string): OllamaTag[] {
  const prefix = `${name.toLowerCase()}:`;
  const versions = links(html).filter(({ path }) => path.toLowerCase().startsWith(prefix));
  if (versions.length === 0) throw unavailable();
  const tags = new Map<string, OllamaTag & { digest: string | null }>();
  for (const { path, content } of versions) {
    const tag = path.slice(prefix.length);
    const text = plainText(content);
    const size = /(\d+(?:\.\d+)?)\s?(KB|MB|GB|TB)\b/.exec(text);
    if (!size || !OLLAMA_TAG_PATTERN.test(tag) || tags.has(tag) || /\bMLX\b/.test(text) || /cloud/i.test(tag)) continue;
    const bytes = Math.round(Number(size[1]) * (UNITS[size[2] ?? ""] ?? 0));
    if (bytes >= 1 && bytes <= MAX_MACHINE_MODEL_BYTES) tags.set(tag, { tag, bytes, digest: /\b[0-9a-f]{12}\b/.exec(text)?.[0] ?? null });
  }
  const all = [...tags.values()];
  // `latest` e so outro nome de uma das versoes: aparece quando e a unica com aquele arquivo.
  return all
    .filter((entry) => entry.tag !== "latest" || !entry.digest || !all.some((other) => other.tag !== "latest" && other.digest === entry.digest))
    .slice(0, MAX_OLLAMA_TAGS)
    .map(({ tag, bytes }) => ({ tag, bytes }));
}

/** O manifesto do registro: so serve o modelo de um arquivo so (GGUF), que o `llama-server` abre. */
export function parseOllamaManifest(manifest: unknown): OllamaFile {
  const layers = (manifest as { layers?: unknown } | null)?.layers;
  if (!Array.isArray(layers)) throw new OllamaLibraryError("ollama_model_not_supported");
  const typed = layers as { mediaType?: unknown; digest?: unknown; size?: unknown }[];
  const models = typed.filter((layer) => layer.mediaType === MODEL_LAYER);
  const [model] = models;
  const sha256 = typeof model?.digest === "string" ? /^sha256:([0-9a-f]{64})$/.exec(model.digest)?.[1] : undefined;
  const bytes = model?.size;
  if (models.length !== 1 || !sha256 || typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 1 || bytes > MAX_MACHINE_MODEL_BYTES || typed.some((layer) => layer.mediaType === ADAPTER_LAYER)) {
    throw new OllamaLibraryError("ollama_model_not_supported");
  }
  return { bytes, sha256 };
}

/**
 * A biblioteca publica do Ollama, lida pela API: o navegador nunca fala com ela. So estes dois servidores, sem seguir redirecionamento,
 * com teto de tempo e de tamanho. As paginas ficam 10 minutos em memoria; o manifesto e sempre lido na hora do pedido.
 */
export class HttpOllamaLibraryGateway implements OllamaLibraryGateway {
  private readonly cache = new Map<string, { until: number; value: unknown }>();

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  search(query: string): Promise<OllamaModelDto[]> {
    const words = query.toLowerCase();
    return this.cached(`search ${words}`, async () => parseOllamaSearch(await this.read(`${SITE}/search?q=${encodeURIComponent(words)}`, "text/html")));
  }

  tags(name: string): Promise<OllamaTag[]> {
    return this.cached(`tags ${name.toLowerCase()}`, async () => parseOllamaTags(await this.read(`${SITE}/${pathOf(name)}/tags`, "text/html"), name));
  }

  async file({ name, tag }: OllamaModelRef): Promise<OllamaFile> {
    const body = await this.read(`${REGISTRY}/v2/${pathOf(name)}/manifests/${tag}`, MANIFEST_TYPE);
    let manifest: unknown;
    try {
      manifest = JSON.parse(body);
    } catch {
      throw unavailable();
    }
    return parseOllamaManifest(manifest);
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const kept = this.cache.get(key);
    if (kept && kept.until > this.now()) return kept.value as T;
    const value = await load();
    this.cache.delete(key);
    this.cache.set(key, { until: this.now() + CACHE_MS, value });
    if (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
    return value;
  }

  private async read(url: string, accept: string): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept, "user-agent": "timeline-api" } });
      if (response.ok) return await limitedText(response);
      await response.body?.cancel();
    } catch {
      throw unavailable();
    }
    throw response.status === 404 ? new OllamaLibraryError("ollama_model_not_found") : unavailable();
  }
}

const pathOf = (name: string) => (name.includes("/") ? name : `library/${name}`);

async function limitedText(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk as Uint8Array);
  }
  return Buffer.concat(chunks).toString("utf8");
}
