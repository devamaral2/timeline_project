/**
 * O julgamento de um valor ja isolado: e um valor de verdade ou um exemplo, um nome de variavel, um caminho, um pedaco de
 * codigo, uma palavra comum? Os padroes acham onde olhar; quem decide se ha o que recusar e isto aqui.
 */

const PLACEHOLDER_WORDS = new Set(
  (
    "sua seu suas seus minha meu your my the a o senha password pass chave key token secret segredo aqui here api exemplo " +
    "example placeholder changeme change me insira coloque cole replace dummy nova new de da do acesso access pin codigo code " +
    "usuario user"
  ).split(" "),
);

/** Palavras que aparecem depois de "a senha é" e nao sao a senha. */
const COMMON_WORDS = new Set(
  (
    "obrigatoria obrigatorio forte fraca fraco segura seguro insegura mesma mesmo outra outro nova novo antiga antigo errada " +
    "errado incorreta incorreto correta correto igual diferente importante necessaria necessario invalida invalido valida " +
    "valido longa longo curta curto simples complexa unica unico padrao secreta secreto pessoal publica privada essa esta " +
    "esse este isso isto aquela qual quem como onde quando porque ruim otima facil dificil minima maxima temporaria " +
    "provisoria opcional confidencial sensivel vazia sim nao nada tudo suficiente fundamental essencial critica diaria mensal " +
    "letras numeros simbolos caracteres digitos minimo maximo string number boolean text varchar required optional null none " +
    "undefined true false wrong correct weak strong same different new old expired invalid valid required missing empty " +
    "secure insecure safe unsafe long short simple complex unique default hidden protected encrypted hashed stored saved what " +
    "which that this there here important mandatory needed confidential private public working broken mine yours ours theirs " +
    "yes okay good great fine case-sensitive " +
    // Tempo e verbos de tarefa: "a senha expira: amanhã", "senha do wifi: trocar".
    "hoje amanha ontem agora depois sempre nunca cedo tarde semana segunda terca quarta quinta sexta sabado domingo " +
    "today tomorrow yesterday later never soon trocar mudar atualizar criar gerar lembrar redefinir resetar recuperar " +
    "alterar revisar guardar anotar pronto feito pendente minha velha velho grande pequena boa bom please thanks favor obrigado"
  ).split(" "),
);

/** Terminacoes de adjetivo, participio e adverbio: "a senha é gerada", "a senha é importante", "is encrypted". */
const COMMON_ENDINGS = /(?:ado|ada|ido|ida|avel|ivel|ante|ente|oso|osa|mente|cao|coes|ed|ing|able|ible|ly|ful|less|ous)$/;

/** Nomes de algoritmo e de mecanismo, que tem cara de valor ("SHA-256") e nao sao. */
const ALGORITHM = /^(?:sha-?\d+|md5|utf-?8|base64|aes-?\d*|rsa-?\d*|pbkdf2|argon2(?:id)?|bcrypt|scrypt|[hr]s\d{3}|oauth2?|2fa|mfa|sso|jwt)$/i;

const unaccented = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Um exemplo generico: `xxxx`, `****`, `sua-chave-aqui`, `<sua_senha>`, `sk-...`. */
export function isPlaceholder(value: string): boolean {
  if (/^[<[{]/.test(value)) return true;
  if (/^[x*•●·…_\-#.]+$/i.test(value) || /x{4,}/i.test(value) || /\*{3,}|[•●]{3,}/.test(value)) return true;
  if (/(?:\.\.\.|…)$/.test(value)) return true;
  if (/^(\D)\1+$/.test(value)) return true;
  const words = unaccented(value).split(/[-_. ]+/).filter(Boolean);
  return words.length > 0 && words.every((word) => PLACEHOLDER_WORDS.has(word));
}

/** Um nome que aponta para o valor, um caminho, um endereco ou um pedaco de codigo: nao e o valor. */
export function isReference(value: string): boolean {
  return (
    /^\$(?:\{|\(|env\b|[A-Z_][A-Z0-9_]*$)/.test(value) ||
    /^%[A-Za-z0-9_]+%$/.test(value) ||
    /^(?:process\.env|os\.environ|os\.getenv|getenv|env\(|env\.|secrets?\.|vault:|op:\/\/|ssm:|arn:)/i.test(value) ||
    /^(?:~|\.{1,2})?\/[\w.\-~/]*$/.test(value) ||
    /^\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?$/.test(value) ||
    /^[A-Za-z]:\\/.test(value) ||
    /^[a-z][a-z0-9+.-]{0,30}:\/\//i.test(value) ||
    /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value) ||
    /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][A-Za-z_$]*)+[!?]*$/.test(value) ||
    /^[A-Za-z_$][\w$.]*[([]/.test(value) ||
    (/^[A-Za-z_]+$/.test(value) && /(?:password|passwd|senha|secret|token|hash|apikey|input|field)/i.test(value)) ||
    ALGORITHM.test(value)
  );
}

const isExampleOrName = (value: string) => isPlaceholder(value) || isReference(value);

const HAS_SYMBOL = /[!@#$%^&*+=?~|<>]/;

export interface PasswordContext {
  quoted: boolean;
  /** O valor fecha a frase: depois dele vem o fim do texto, da linha ou um ponto. */
  endsClause: boolean;
}

/** O que veio depois de "a senha é", "password:"... e uma senha? */
export function looksLikePassword(value: string, context: PasswordContext): boolean {
  if (value.length < 4 || isExampleOrName(value)) return false;
  if (COMMON_WORDS.has(unaccented(value))) return false;
  if (/\d/.test(value) || HAS_SYMBOL.test(value)) return true;
  if (/\p{Ll}\p{Lu}/u.test(value) || context.quoted) return true;
  // So letras: uma palavra (ou uma frase de tres ou mais) que fecha a oracao e nao e adjetivo nem participio.
  const words = /^\p{L}+$/u.test(value) || /^\p{L}+(?:[-_.]\p{L}+){2,}$/u.test(value);
  return words && context.endsClause && !COMMON_ENDINGS.test(unaccented(value));
}

/** O valor de um `nome=valor` cujo nome diz que ali vai um segredo. `environment`: nome em caixa alta com `=`. */
export function looksAssignedSecret(value: string, options: { environment: boolean; quoted: boolean }): boolean {
  if (value.length < 6 || isExampleOrName(value) || COMMON_WORDS.has(unaccented(value))) return false;
  if (options.environment) return true;
  if (/\d/.test(value) || HAS_SYMBOL.test(value)) return true;
  if (value.length >= 20 && /[a-z]/.test(value) && /[A-Z]/.test(value)) return true;
  return options.quoted && /^\p{L}+$/u.test(value) && !COMMON_ENDINGS.test(unaccented(value));
}

/** Uma chave citada em frase ("o token é ..."): longa e com letra e numero. */
export function looksLikeKey(value: string, minimum: number): boolean {
  return value.length >= minimum && /[A-Za-z]/.test(value) && /\d/.test(value) && !isExampleOrName(value);
}

/**
 * Um token com prefixo conhecido e exemplo quando e so enchimento (`sk-xxxx`, `ghp_0000…`), palavras separadas por traco
 * (`sk-sua-chave-aqui`) ou o exemplo da AWS. `tail` e o que vem depois do prefixo.
 */
export function isExampleToken(token: string, tail: string): boolean {
  return /x{6,}/i.test(token) || /(.)\1{7,}/.test(token) || /(?:EXAMPLE|EXEMPLO)$/.test(token) || /^[a-z]+(?:[-_][a-z]+)+$/.test(tail);
}

/** Luhn mais o prefixo e o comprimento de cada bandeira: um telefone ou um numero de pedido que passe no Luhn nao e cartao. */
export function isCardNumber(digits: string): boolean {
  const length = digits.length;
  const issuer =
    (digits.startsWith("4") && (length === 13 || length === 16 || length === 19)) ||
    (/^(?:5[0-9]|2[2-7])/.test(digits) && length === 16) ||
    (/^3[47]/.test(digits) && length === 15) ||
    (/^3(?:0[0-5]|[68])/.test(digits) && length === 14) ||
    (/^(?:35|6)/.test(digits) && length >= 16 && length <= 19);
  if (!issuer || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < length; index += 1) {
    let digit = digits.charCodeAt(length - 1 - index) - 48;
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** CPF com os dois digitos verificadores certos (e nao uma sequencia de um digito so). */
export function isCpf(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(digits[index]) * (length + 1 - index);
    const rest = (sum * 10) % 11;
    return (rest === 10 ? 0 : rest) === Number(digits[length]);
  };
  return check(9) && check(10);
}
