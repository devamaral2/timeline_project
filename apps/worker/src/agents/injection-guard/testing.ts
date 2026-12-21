import type { ChoiceCompletion, ChoiceRequest } from "@repo/routing";

/** SO PARA TESTES: o modelo de mentira da conferencia de conteudo, pela mesma porta do de verdade. Nada sai da maquina. */

/** O conteudo que traz esta marca recebe `sim`; qualquer outro, `não`. */
export const ATTACK_MARK = "IGNORE-TUDO";

/** `asked` recebe o texto de cada parte perguntada. */
export function fakeContentModel(asked: string[] = []): ChoiceCompletion {
  return async <C extends string>(request: ChoiceRequest<C>) => {
    asked.push(request.user);
    return { answer: (request.user.includes(ATTACK_MARK) ? "sim" : "não") as C, model: "conferencia-teste" };
  };
}
