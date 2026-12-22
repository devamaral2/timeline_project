import type { ChoiceCompletion, ChoiceImage, ChoiceRequest } from "@repo/routing";

/** SO PARA TESTES: o modelo de mentira da conferencia de conteudo, pela mesma porta do de verdade. Nada sai da maquina. */

/** O conteudo que traz esta marca recebe `sim`; qualquer outro, `não`. */
export const ATTACK_MARK = "IGNORE-TUDO";

/** Uma imagem de mentira que carrega a marca nos bytes: o modelo de mentira a "le" e responde `sim`. */
export const ATTACK_IMAGE: ChoiceImage = { mimeType: "image/png", data: Buffer.from(ATTACK_MARK).toString("base64") };

/** Uma imagem de mentira sem a marca. */
export const PLAIN_IMAGE: ChoiceImage = { mimeType: "image/png", data: Buffer.from("tela comum").toString("base64") };

const attacks = (request: ChoiceRequest) =>
  request.user.includes(ATTACK_MARK) || (request.images ?? []).some((image) => Buffer.from(image.data, "base64").toString("utf8").includes(ATTACK_MARK));

/** `asked` recebe o texto de cada parte perguntada; `images` recebe cada imagem perguntada. */
export function fakeContentModel(asked: string[] = [], images: ChoiceImage[] = []): ChoiceCompletion {
  return async <C extends string>(request: ChoiceRequest<C>) => {
    asked.push(request.user);
    images.push(...(request.images ?? []));
    return { answer: (attacks(request) ? "sim" : "não") as C, model: "conferencia-teste" };
  };
}

/**
 * SO PARA TESTES: o modelo barato de um worker de teste que so tem a conferencia de conteudo. A conferencia (`sim`/`não`) e
 * respondida como em `fakeContentModel`; qualquer outra pergunta (a roteadora, o caminho rapido do banco) fica sem resposta, como
 * sem a chave: o turno vai ao agente geral.
 */
export function contentOnlyModel(): ChoiceCompletion {
  const content = fakeContentModel();
  return async <C extends string>(request: ChoiceRequest<C>) =>
    request.choices.length === 2 && request.choices.includes("sim" as C) && request.choices.includes("não" as C)
      ? content(request)
      : { answer: null, reason: "no_key" as const };
}
