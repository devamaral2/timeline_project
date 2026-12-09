const PROVIDERS = ["anthropic", "openai", "openrouter", "opencode_go"] as const;
const MAX_MODEL_LENGTH = 200;

/** A IA que escreveu o conteudo de um artefato. */
export interface ArtifactModel {
  provider: (typeof PROVIDERS)[number];
  model: string;
}

/** O par como veio de fora (cabecalho, banco, resposta do provedor); um par incompleto ou desconhecido nao vale nada. */
export function artifactModelOf(provider: unknown, model: unknown): ArtifactModel | undefined {
  const known = PROVIDERS.find((candidate) => candidate === provider);
  if (!known || typeof model !== "string") return undefined;
  const id = model.trim();
  return id && id.length <= MAX_MODEL_LENGTH ? { provider: known, model: id } : undefined;
}
