/** O id de um provedor do catalogo (spec #434). O `claude_code` fica de fora: os pedidos dele nao marcam artefato. */
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_MODEL_LENGTH = 200;

/** A IA que escreveu o conteudo de um artefato. */
export interface ArtifactModel {
  provider: string;
  model: string;
}

/** O par como veio de fora (cabecalho, banco, resposta do provedor); um par incompleto ou mal formado nao vale nada. */
export function artifactModelOf(provider: unknown, model: unknown): ArtifactModel | undefined {
  if (typeof provider !== "string" || !PROVIDER_ID.test(provider) || typeof model !== "string") return undefined;
  const id = model.trim();
  return id && id.length <= MAX_MODEL_LENGTH ? { provider, model: id } : undefined;
}
