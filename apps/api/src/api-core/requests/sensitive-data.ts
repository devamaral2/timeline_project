import { SENSITIVE_DATA_CODE, type SensitiveDataKind, sensitiveDataText } from "@repo/contracts";
import { sanitize, SANITIZER_MAX_CHARS } from "@repo/sanitizer";
import { HttpError } from "../../common/http-errors";
import { InvalidInputError } from "../agent/errors/agent.errors";

/**
 * O pedido com dado sensivel (#448): 400 com o codigo, o tipo e o texto que a pessoa le. O valor achado nao entra no erro.
 * O registrador das rotas grava no log so o tipo e a rota.
 */
export class SensitiveDataRefusedError extends HttpError {
  constructor(readonly kind: SensitiveDataKind) {
    super(400, sensitiveDataText(kind), { code: SENSITIVE_DATA_CODE, kind });
  }
}

/**
 * O sanitizador (`@repo/sanitizer`) sobre os textos de um pedido ao agente, um por um. Toda rota que cria pedido o chama
 * depois de validar a forma e antes de ler ou gravar qualquer coisa: o recusado nao entra em banco nenhum, e o worker,
 * que so pega o que esta no `agents.db`, nao o ve. A excecao e a mensagem do chat que a
 * pessoa, avisada, mandou enviar mesmo assim (`allowSensitive`): a rota nao o chama. O texto livre de um agente da pessoa tambem passa aqui ao ser salvo
 * (spec #509), porque vai a um modelo. Salvar tarefas, artefatos e outros dados da pessoa nao passa por aqui.
 */
export function refuseSensitiveData(...texts: readonly string[]): void {
  for (const text of texts) {
    const result = sanitize(text);
    if (result.ok) continue;
    if (result.reason === "too_long") throw new InvalidInputError(`the text is longer than ${SANITIZER_MAX_CHARS} characters`);
    throw new SensitiveDataRefusedError(result.kind);
  }
}
