/**
 * Os modelos da biblioteca do Ollama que a pessoa procura por palavra e baixa no computador dela (ADR 0098). O Ollama so serve o
 * arquivo: quem o roda e o mesmo `llama-server` dos modelos sugeridos. O navegador manda so o id (`ollamaModelId`); o
 * tamanho e o sha256 do arquivo quem os le do registro do Ollama e a API, e o endereco quem o monta e o computador, sempre no
 * mesmo servidor.
 */
import type { MachineModelSpec } from "./machines";

/** `nome` (biblioteca oficial) ou `dono/nome` (publicado por alguem). Uma barra so, e cada parte comeca por letra ou numero. */
export const OLLAMA_NAME_PATTERN = /^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A versao de um modelo ("8b", "0.8b-q8_0", "latest"). */
export const OLLAMA_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MIN_OLLAMA_QUERY = 2;
export const MAX_OLLAMA_QUERY = 60;

export interface OllamaModelRef {
  name: string;
  tag: string;
}

/**
 * O id de um modelo do Ollama no computador: `ollama~qwen3~8b`, `ollama~dono~nome~versao`. O til nao existe nos nomes do Ollama, entao
 * dois modelos diferentes nunca dao o mesmo id, e ele vale em nome de arquivo e em endereco sem escape.
 */
export const ollamaModelId = ({ name, tag }: OllamaModelRef): string => `ollama~${name.replace("/", "~")}~${tag}`.toLowerCase();

/** O nome e a versao de um id do Ollama (em minusculas: o registro nao as diferencia); `null` para o id de outro modelo. */
export function ollamaModelRef(id: string): OllamaModelRef | null {
  const [prefix, ...parts] = id.split("~");
  const tag = parts.pop();
  const name = parts.join("/");
  return prefix === "ollama" && tag !== undefined && OLLAMA_NAME_PATTERN.test(name) && OLLAMA_TAG_PATTERN.test(tag) ? { name, tag } : null;
}

/** O nome que a pessoa le: "qwen3 8b", e so "qwen3" na versao `latest`. O relato do computador aceita ate 40 letras. */
export function ollamaModelName({ name, tag }: OllamaModelRef): string {
  const short = name.slice(name.indexOf("/") + 1);
  return (tag.toLowerCase() === "latest" ? short : `${short} ${tag}`).slice(0, 40).trim();
}

/** Quem publicou: o dono do nome, ou o proprio Ollama nos modelos da biblioteca oficial. */
export const ollamaPublisher = (name: string): string => (name.includes("/") ? name.slice(0, name.indexOf("/")) : "Ollama");
export const OLLAMA_COMPANY_ID = "ollama";

/** O endereco do arquivo de um modelo: sempre num destes dois servidores, montado de partes ja conferidas. */
export function machineModelUrl(spec: Pick<MachineModelSpec, "source" | "sha256">): string {
  if (spec.source.kind === "huggingface") {
    return `https://huggingface.co/${spec.source.repository}/resolve/${spec.source.revision}/${spec.source.file}`;
  }
  const { name } = spec.source;
  return `https://registry.ollama.ai/v2/${name.includes("/") ? name : `library/${name}`}/blobs/sha256:${spec.sha256}`;
}

/** Um resultado da busca: uma familia, com as versoes a escolher em `GET /api/ai/ollama-models/tags`. */
export interface OllamaModelDto {
  name: string;
  /** O que o Ollama diz do modelo, em ingles; `null` quando nao diz nada. */
  description: string | null;
  /** Os tamanhos anunciados ("4b", "8b"), na ordem do Ollama; vazio quando ha um so. */
  sizes: string[];
  /** "tools", "vision", "thinking". */
  capabilities: string[];
  /** Quantas vezes foi baixado; `null` quando o Ollama nao diz. */
  downloads: number | null;
}

/** `GET /api/ai/ollama-models?q=`. */
export interface OllamaSearchDto {
  models: OllamaModelDto[];
}

/** Uma versao que da para baixar: o `id` e o do modelo depois de baixado, para a tela saber se ele ja esta no computador. */
export interface OllamaTagDto {
  tag: string;
  id: string;
  /** O tamanho do download, como o Ollama o anuncia (arredondado). */
  bytes: number;
  ramGb: number;
}

/** `GET /api/ai/ollama-models/tags?name=`. */
export interface OllamaTagsDto {
  name: string;
  tags: OllamaTagDto[];
}

export const MAX_OLLAMA_RESULTS = 30;
export const MAX_OLLAMA_TAGS = 60;

/** Os `code` das recusas da busca e do download, que as telas traduzem. */
export const OLLAMA_ERROR_CODES = ["ollama_unavailable", "ollama_model_not_found", "ollama_model_not_supported"] as const;
export type OllamaErrorCode = (typeof OLLAMA_ERROR_CODES)[number];
export const OLLAMA_ERROR_MESSAGES: Record<OllamaErrorCode, string> = {
  ollama_unavailable: "A busca no Ollama não respondeu. Tente de novo em instantes.",
  ollama_model_not_found: "O Ollama não tem mais esse modelo.",
  ollama_model_not_supported: "Esse modelo do Ollama não roda no computador por aqui. Escolha outra versão.",
};
