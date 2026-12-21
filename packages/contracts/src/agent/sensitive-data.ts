/**
 * A recusa por dado sensivel (#448): o codigo, os tipos e o texto que a pessoa le. A API responde com eles, e web, Android
 * e desktop mostram o texto como veio. A lista de tipos e a do `@repo/sanitizer` (um teste da API confere): os contratos
 * nao dependem de outro pacote.
 */

export const SENSITIVE_DATA_CODE = "sensitive_data";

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

/** O texto da recusa. Sem o tipo (o rotulo da roteadora, ou uma API mais antiga), o texto generico. */
export function sensitiveDataText(kind?: SensitiveDataKind): string {
  const what = (kind && KIND_LABELS[kind]) || "uma senha, uma chave ou um dado pessoal";
  return `Seu pedido parece ter ${what}. Nada foi enviado nem gravado: tire o dado e tente de novo.`;
}

/**
 * O texto de uma execucao que o worker recusou, pelo erro que ela guarda (`sensitive_data: ... (tipo)`); `undefined` para
 * qualquer outro erro. As telas de execucao mostram o erro cru, e este e o unico que se traduz.
 */
export function sensitiveDataRunText(error: string | null | undefined): string | undefined {
  if (!error?.startsWith(`${SENSITIVE_DATA_CODE}:`)) return undefined;
  return sensitiveDataText(SENSITIVE_DATA_KINDS.find((kind) => error.endsWith(`(${kind})`)));
}

/** O corpo da resposta 400 de uma rota que cria pedido ao agente. `error` e o texto inteiro, para mostrar como veio. */
export interface SensitiveDataRefusalDto {
  error: string;
  code: typeof SENSITIVE_DATA_CODE;
  kind: SensitiveDataKind;
}
