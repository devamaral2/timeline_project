import type { OllamaModelDto, OllamaTagsDto } from "@repo/contracts";
import { COMPUTER_MODEL_TEXTS as TEXTS } from "./model-texts";
import { type ComputerGroup, type ComputerModel, formatGb } from "./models";

/**
 * A busca de outros modelos no Ollama (ADR 0100), pronta para a tela. Funções puras, sem React, para o Android as reproduzir pelas
 * fixtures. A pessoa escolhe a família e depois a versão; o que baixa entra na lista do computador como qualquer outro.
 */

/** Quantas versões aparecem antes de a pessoa pedir as outras. */
export const FIRST_VERSIONS = 6;

/** `1,2 mi`, `35 mil`, `800`. */
export function formatCount(count: number): string {
  const short = (value: number) => value.toFixed(value < 10 ? 1 : 0).replace(".", ",").replace(",0", "");
  if (count >= 1e6) return `${short(count / 1e6)} mi`;
  if (count >= 1e3) return `${Math.round(count / 1e3)} mil`;
  return String(count);
}

/** "Versões 1b, 4b, 8b. 1,2 mi downloads"; `null` quando o Ollama não diz nem um nem outro. */
export function ollamaDetail(model: OllamaModelDto): string | null {
  const parts = [
    ...(model.sizes.length > 0 ? [TEXTS.ollamaSizes(model.sizes.join(", "))] : []),
    ...(model.downloads === null ? [] : [TEXTS.ollamaDownloads(formatCount(model.downloads))]),
  ];
  return parts.length > 0 ? parts.join(". ") : null;
}

/** Uma versão a baixar, com o que ela já é no computador escolhido. */
export interface OllamaVersion {
  id: string;
  tag: string;
  /** O nome que os avisos dizem: "qwen3 8b". */
  name: string;
  /** "5,2 GB no disco, 12 GB de RAM recomendados". */
  needs: string;
  /** O modelo já está na lista do computador (pedido, baixando ou pronto): o que ela diz dele, no lugar do botão. */
  known: string | null;
  /** O nome acessível do botão de baixar. */
  label: string;
}

const knownText = (model: ComputerModel | undefined): string | null =>
  model && (model.pending !== null || model.state !== "available") ? (model.pending ?? model.status) : null;

export function ollamaVersions({ name, tags }: OllamaTagsDto, target: ComputerGroup | undefined): OllamaVersion[] {
  return tags.map(({ id, tag, bytes, ramGb }) => {
    const size = formatGb(bytes);
    return {
      id, tag, name: `${name} ${tag}`, needs: TEXTS.needs(size, ramGb), known: knownText(target?.models.find((model) => model.id === id)),
      label: TEXTS.downloadLabel(`${name} ${tag}`, size, null),
    };
  });
}
