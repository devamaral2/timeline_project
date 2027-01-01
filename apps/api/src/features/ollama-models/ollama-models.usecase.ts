import {
  type MachineModelSpec, MAX_OLLAMA_QUERY, MIN_OLLAMA_QUERY, OLLAMA_COMPANY_ID, OLLAMA_NAME_PATTERN, ollamaModelId, ollamaModelName, type OllamaModelRef,
  ollamaModelRef, ollamaPublisher, type OllamaSearchDto, type OllamaTagsDto, recommendedRamGb,
} from "@repo/contracts";
import { MACHINE_MODEL_ID_PATTERN } from "@repo/contracts";
import { localModelSpec } from "@repo/contracts/local-models";
import { BadRequestError, HttpError } from "../../common/http-errors";
import { OllamaLibraryError, type OllamaLibraryGateway } from "../../infrastructure/ollama/ollama-library.gateway";

const STATUS = { ollama_unavailable: 502, ollama_model_not_found: 404, ollama_model_not_supported: 422 } as const;

/** Procurar na biblioteca do Ollama e descobrir o que o computador baixa (ADR 0100). A API so le: nunca baixa nem roda modelo. */
export class OllamaModelsUseCase {
  constructor(private readonly library: OllamaLibraryGateway) {}

  async search(query: string): Promise<OllamaSearchDto> {
    const words = query.replace(/\s+/g, " ").trim();
    if (words.length < MIN_OLLAMA_QUERY || words.length > MAX_OLLAMA_QUERY) {
      throw new BadRequestError(`A busca leva de ${MIN_OLLAMA_QUERY} a ${MAX_OLLAMA_QUERY} letras.`);
    }
    return { models: await this.answer(() => this.library.search(words)) };
  }

  async tags(name: string): Promise<OllamaTagsDto> {
    if (!OLLAMA_NAME_PATTERN.test(name)) throw new BadRequestError("O nome do modelo não é válido.");
    const tags = await this.answer(() => this.library.tags(name));
    return {
      name,
      tags: tags
        .map(({ tag, bytes }) => ({ tag, id: ollamaModelId({ name, tag }), bytes, ramGb: recommendedRamGb(bytes) }))
        .filter((entry) => MACHINE_MODEL_ID_PATTERN.test(entry.id)),
    };
  }

  /** O que o computador precisa para baixar um modelo: um sugerido ou um do Ollama, este lido do registro agora. `null` quando nao e nenhum dos dois. */
  async download(modelId: string): Promise<MachineModelSpec | null> {
    const suggested = localModelSpec(modelId);
    if (suggested) return suggested;
    const ref = ollamaModelRef(modelId);
    return ref && this.fromOllama(modelId, ref);
  }

  private async fromOllama(id: string, ref: OllamaModelRef): Promise<MachineModelSpec> {
    const { bytes, sha256 } = await this.answer(() => this.library.file(ref));
    return { id, name: ollamaModelName(ref), company: ollamaPublisher(ref.name), companyId: OLLAMA_COMPANY_ID, bytes, sha256, source: { kind: "ollama", ...ref } };
  }

  private async answer<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof OllamaLibraryError) throw new HttpError(STATUS[error.code], error.message, { code: error.code });
      throw error;
    }
  }
}
