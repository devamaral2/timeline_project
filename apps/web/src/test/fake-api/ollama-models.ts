import type { OllamaModelDto, OllamaTagDto } from "@repo/contracts";
import { ollamaSearchSchema, ollamaTagsSchema } from "@repo/contracts/schemas";
import type { FakeArea } from ".";

/** A busca no Ollama (`/api/ai/ollama-models`, ADR 0098): as famílias cujo nome tem a palavra e as versões de cada uma. */

export const OLLAMA_MODELS_FIXTURE: OllamaModelDto[] = [
  { name: "qwen3", description: "Qwen3 is the latest generation of large language models.", sizes: ["4b", "8b"], capabilities: ["tools"], downloads: 32_042_829 },
  { name: "ana/qwen-pt", description: null, sizes: [], capabilities: [], downloads: 912 },
];

export const OLLAMA_TAGS_FIXTURE: Record<string, OllamaTagDto[]> = {
  qwen3: [
    { tag: "4b", id: "ollama~qwen3~4b", bytes: 2_500_000_000, ramGb: 8 },
    { tag: "8b", id: "ollama~qwen3~8b", bytes: 5_200_000_000, ramGb: 12 },
    ...[1, 2, 3, 4, 5, 6].map((step) => ({ tag: `8b-q${step}`, id: `ollama~qwen3~8b-q${step}`, bytes: 6_000_000_000, ramGb: 12 })),
  ],
  "ana/qwen-pt": [],
};

export function ollamaModelsArea(): FakeArea {
  return {
    name: "modelos do Ollama",
    routes: [
      {
        method: "GET", path: "/api/ai/ollama-models", output: ollamaSearchSchema,
        handle: ({ query }) => ({ status: 200, body: { models: OLLAMA_MODELS_FIXTURE.filter((model) => model.name.includes(query.get("q") ?? "")) } }),
      },
      {
        method: "GET", path: "/api/ai/ollama-models/tags", output: ollamaTagsSchema,
        handle: ({ query }) => {
          const name = query.get("name") ?? "";
          const tags = OLLAMA_TAGS_FIXTURE[name];
          return tags ? { status: 200, body: { name, tags } } : { status: 404, code: "ollama_model_not_found" };
        },
      },
    ],
  };
}
