/**
 * O filtro de padroes que roda antes do Bonsai, de graca: valores que tem forma fixa (cartao, CPF, chaves e tokens com
 * prefixo conhecido, chave privada, URL com senha). Pega esses mesmo com o Bonsai fora do ar; o resto (uma senha solta, um
 * codigo de verificacao) fica com o Bonsai. Exemplos genericos (`<sua_chave>`, `usuario:senha`) nao casam.
 */
export type SensitiveKind = "card" | "cpf" | "api_key" | "private_key" | "url_credentials";

const PLACEHOLDER_SECRET = /^(?:<[^>]*>|\*+|x+|senha|password|pass|secret|segredo|sua_?senha|your_?password|\.\.\.)$/i;

function luhn(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** CPF com os dois digitos verificadores certos (e nao uma sequencia de um digito so). */
function validCpf(digits: string): boolean {
  if (/^(\d)\1{10}$/.test(digits)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(digits[index]) * (length + 1 - index);
    const rest = (sum * 10) % 11;
    return (rest === 10 ? 0 : rest) === Number(digits[length]);
  };
  return check(9) && check(10);
}

const PATTERNS: readonly { kind: SensitiveKind; test: (text: string) => boolean }[] = [
  {
    kind: "private_key",
    test: (text) => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text),
  },
  {
    kind: "api_key",
    test: (text) =>
      /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abposr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})/.test(text),
  },
  {
    kind: "url_credentials",
    test: (text) => {
      for (const match of text.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@]+):([^\s@/]+)@/gi)) {
        if (!PLACEHOLDER_SECRET.test(match[2] ?? "")) return true;
      }
      return false;
    },
  },
  {
    kind: "card",
    test: (text) => {
      for (const match of text.matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) {
        const digits = match[0].replace(/\D/g, "");
        if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return true;
      }
      return false;
    },
  },
  {
    kind: "cpf",
    test: (text) => {
      for (const match of text.matchAll(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g)) {
        if (validCpf(match[0].replace(/\D/g, ""))) return true;
      }
      return false;
    },
  },
];

/** O primeiro padrao de dado sensivel que o texto traz, ou `undefined`. */
export function findSensitivePattern(text: string): SensitiveKind | undefined {
  return PATTERNS.find((pattern) => pattern.test(text))?.kind;
}

/**
 * O pedido traz um dado sensivel: a roteadora para aqui e o worker falha a execucao com `sensitive_data`, sem nova
 * tentativa. `detector` diz quem viu: o filtro de padroes ou o Bonsai (o rotulo `SENSIVEL`).
 */
export class SensitiveDataError extends Error {
  constructor(
    readonly detector: "pattern" | "bonsai",
    readonly kind?: SensitiveKind,
  ) {
    super(`sensitive_data: the request carries a sensitive value (${kind ?? detector})`);
    this.name = "SensitiveDataError";
  }
}
