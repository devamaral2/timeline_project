/**
 * A recusa por dado sensivel (#448): o codigo, os tipos e o texto que a pessoa le. A API responde com eles, e web, Android
 * e desktop mostram o texto como veio. A lista de tipos e a do `@repo/sanitizer` (um teste da API confere): os contratos
 * nao dependem de outro pacote.
 */

export const SENSITIVE_DATA_CODE = "sensitive_data";

/** O tipo da recusa da roteadora, que viu um dado sensivel mas nao diz qual (o mesmo do `@repo/sanitizer`). */
export const UNTYPED_SENSITIVE_DATA_KIND = "other";

export const SENSITIVE_DATA_KINDS = ["private_key", "api_key", "url_credentials", "card", "cpf", "password", "pin", "verification_code"] as const;

export type SensitiveDataKind = (typeof SENSITIVE_DATA_KINDS)[number];

const KIND_LABELS: Record<SensitiveDataKind, string> = {
  private_key: "uma chave privada",
  api_key: "uma chave de acesso",
  url_credentials: "um endereço com senha",
  card: "um número de cartão",
  cpf: "um CPF",
  password: "uma senha",
  pin: "um PIN",
  verification_code: "um código de verificação",
};

/**
 * O texto da recusa que a pessoa le (ADR 0062). Diz as tres coisas que ela precisa saber: que esta compartilhando um dado
 * sensivel, qual (o tipo, nunca o valor) e que foi por isso que o pedido foi barrado; o fim diz o que fazer. Sem o tipo (uma
 * API mais antiga) o texto lista o que o sanitizador procura.
 */
const refusalLead = (kind?: SensitiveDataKind) =>
  `Você está compartilhando um dado sensível (${(kind && KIND_LABELS[kind]) || "uma senha, uma chave ou um dado pessoal"}), e foi por isso que o pedido foi barrado.`;

/** A recusa da API: o pedido foi barrado antes de qualquer envio, entao nada foi enviado nem gravado. */
export function sensitiveDataText(kind?: SensitiveDataKind): string {
  return `${refusalLead(kind)} Nada foi enviado nem gravado: tire o dado e tente de novo.`;
}

/**
 * A recusa depois do envio, que o worker (ou a roteadora) escreve na execucao: a API ja gravou o pedido, entao o texto ficou
 * na conversa e a frase "nada foi gravado" nao vale. `ROUTER_SENSITIVE_DATA_TEXT` e a roteadora, que nao diz o tipo.
 */
export function sensitiveDataSavedText(kind?: SensitiveDataKind): string {
  return `${refusalLead(kind)} O texto ficou na conversa: tire o dado e envie de novo.`;
}

/** O botao da recusa no chat: a pessoa leu o aviso e envia a mesma mensagem assim mesmo (`allowSensitive`). */
export const SENSITIVE_DATA_SEND_ANYWAY = "Enviar mesmo assim";

export const ROUTER_SENSITIVE_DATA_TEXT =
  "Você está compartilhando um dado sensível, e foi por isso que o pedido foi barrado. O texto ficou na conversa: tire o dado e envie de novo.";

/**
 * O texto de uma execucao que o worker recusou, pelo erro que ela guarda (`sensitive_data: ... (tipo)`); `undefined` para
 * qualquer outro erro. As telas de execucao mostram o erro cru, e este e o unico que se traduz.
 */
export function sensitiveDataRunText(error: string | null | undefined): string | undefined {
  if (!error?.startsWith(`${SENSITIVE_DATA_CODE}:`)) return undefined;
  if (error.endsWith(`(${UNTYPED_SENSITIVE_DATA_KIND})`)) return ROUTER_SENSITIVE_DATA_TEXT;
  return sensitiveDataSavedText(SENSITIVE_DATA_KINDS.find((kind) => error.endsWith(`(${kind})`)));
}

/** O corpo da resposta 400 de uma rota que cria pedido ao agente. `error` e o texto inteiro, para mostrar como veio. */
export interface SensitiveDataRefusalDto {
  error: string;
  code: typeof SENSITIVE_DATA_CODE;
  kind: SensitiveDataKind;
}
