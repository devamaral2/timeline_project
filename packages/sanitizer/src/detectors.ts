/**
 * Os padroes, em dois grupos: `refuse` so acha um valor de verdade e e motivo para recusar o pedido; `mask` e mais largo,
 * serve aos registros e nunca recusa nada. A mascara usa os dois.
 *
 * Os padroes de chaves, de chave privada, de endereco com senha, de `nome=valor` e de caminho vem do `ai-memory`
 * (https://github.com/akitaonrails/ai-memory, `crates/ai-memory-core/src/sanitize.rs`: ultima mudanca no commit
 * c5dce89ccde4a67dfbb9b0888db2d2420ac13742, conferido contra o 7b2349d3d1eeea5e59ad5e1d35a0ed1ab9e3bcc0 em 22/12/2026),
 * licenca MIT, Copyright (c) 2026 Fabio Akita (`fixtures/ai-memory-LICENSE`). As camadas de texto (invisiveis, terminal,
 * escapes de JSON) estao em `view.ts` e `terminal.ts`.
 * La o motor de expressoes e de tempo linear; o do JavaScript nao e. Por isso nada aqui e copia: todo quantificador antes
 * de um literal obrigatorio tem limite, ou so comeca no inicio de uma sequencia (`(?<!...)`), e cada padrao tem um teste
 * com entrada hostil no tamanho maximo. Ao mexer num padrao, mantenha as duas regras.
 */
import {
  isCardNumber,
  isCpf,
  isExampleToken,
  isPlaceholder,
  isReference,
  looksAssignedSecret,
  looksLikeKey,
  looksLikePassword,
} from "./values";

export const SENSITIVE_KINDS = ["private_key", "api_key", "url_credentials", "card", "cpf", "password", "pin", "verification_code"] as const;

/** O tipo do valor achado: e o que a pessoa le ("parece ter uma senha"). Nunca o valor. */
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

/** O que so a mascara esconde. */
export type MaskKind = SensitiveKind | "credential_path";

/** Um trecho da vista do texto, `[start, end)`. */
export interface Finding {
  kind: MaskKind;
  start: number;
  end: number;
}

export interface Detector {
  id: string;
  group: "refuse" | "mask";
  find(text: string): Finding[];
}

const finding = (kind: MaskKind, start: number, length: number): Finding => ({ kind, start, end: start + length });

/** O que casa na posicao `at`, ou `null`: a expressao tem de ter a marca `y`. */
function at(pattern: RegExp, text: string, position: number): RegExpExecArray | null {
  pattern.lastIndex = position;
  return pattern.exec(text);
}

// ---------------------------------------------------------------------------------------------------------------------
// Chave privada

export const KEY_HEADER = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
export const KEY_FOOTER = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_GAP = /(?:\s|\\r|\\n)+/y;
const KEY_ARMOR = /(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset):[^\r\n\\]{0,200}/y;
const KEY_LINE = /[A-Za-z0-9+/=]+/y;

/** Onde acaba o corpo que segue o cabecalho e se ha nele uma linha de chave de verdade (16 ou mais caracteres de base64). */
function keyBody(text: string, from: number): { end: number; real: boolean } {
  let position = from;
  let end = from;
  let real = false;
  for (;;) {
    position += at(KEY_GAP, text, position)?.[0].length ?? 0;
    const armor = real ? null : at(KEY_ARMOR, text, position);
    if (armor) {
      position += armor[0].length;
      continue;
    }
    const line = at(KEY_LINE, text, position)?.[0];
    // Depois da primeira linha de chave, so a ultima do bloco pode ser curta, e ela traz o `=` do fim do base64.
    if (!line || (line.length < 16 && !(real && line.endsWith("=")))) return { end, real };
    const next = text[position + line.length];
    if (next !== undefined && !/[\s"'\\…\-.]/.test(next)) return { end, real };
    if (line.length >= 16 && new Set(line.slice(0, 64)).size > 3) real = true;
    position += line.length;
    end = position;
  }
}

const privateKey: Detector = {
  id: "private_key",
  group: "refuse",
  find(text) {
    const footers = [...text.matchAll(KEY_FOOTER)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
    const headers = [...text.matchAll(KEY_HEADER)];
    const found: Finding[] = [];
    let footerIndex = 0;
    headers.forEach((header, index) => {
      const bodyStart = header.index + header[0].length;
      const body = keyBody(text, bodyStart);
      if (!body.real) return;
      while (footerIndex < footers.length && (footers[footerIndex]?.start ?? 0) < bodyStart) footerIndex += 1;
      const footer = footers[footerIndex];
      const next = headers[index + 1]?.index ?? text.length;
      const end = footer && footer.start < next ? footer.end : body.end;
      found.push({ kind: "private_key", start: header.index, end });
    });
    return found;
  },
};

/** O bloco fechado sem corpo que pareca chave: so a mascara o esconde. */
const privateKeyBlock: Detector = {
  id: "private_key_block",
  group: "mask",
  find(text) {
    const footers = [...text.matchAll(KEY_FOOTER)];
    let footerIndex = 0;
    const found: Finding[] = [];
    let covered = 0;
    for (const header of text.matchAll(KEY_HEADER)) {
      const bodyStart = header.index + header[0].length;
      while (footerIndex < footers.length && (footers[footerIndex]?.index ?? 0) < bodyStart) footerIndex += 1;
      const footer = footers[footerIndex];
      if (!footer || header.index < covered) continue;
      covered = footer.index + footer[0].length;
      found.push({ kind: "private_key", start: header.index, end: covered });
    }
    return found;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Chaves com prefixo conhecido

/** Antes de `sk-` nao pode haver letra (`task-…`, `disk-…`); um escape de URL (`%3D`) conta como separador. */
const AFTER_NON_LETTER = "(?:(?<![A-Za-z])|(?<=%[0-9A-Fa-f]{2}))";

/** Como `AFTER_NON_LETTER`, mas tambem sem `_`, `-` e digito antes: o prefixo e o comeco de um nome, nao o fim de um identificador. */
const AFTER_SEPARATOR = "(?:(?<![A-Za-z0-9_-])|(?<=%[0-9A-Fa-f]{2}))";

interface TokenPattern {
  id: string;
  pattern: RegExp;
  /** O prefixo do fabricante: o que sobra e o que se confere contra exemplo generico. Sem ele, o valor nao e conferido. */
  prefix?: RegExp;
}

const TOKEN_PATTERNS: readonly TokenPattern[] = [
  { id: "sk", pattern: new RegExp(`${AFTER_NON_LETTER}sk-[A-Za-z0-9_-]{16,}`, "g"), prefix: /^sk-(?:ant-|proj-|or-)?/ },
  { id: "stripe", pattern: new RegExp(`${AFTER_NON_LETTER}(?:sk|rk)_(?:live|test)_[A-Za-z0-9_-]{16,}`, "g"), prefix: /^\w\w_\w{4}_/ },
  { id: "github", pattern: /gh[pousr]_[A-Za-z0-9]{20,}/g, prefix: /^gh\w_/ },
  { id: "github_pat", pattern: /github_pat_[A-Za-z0-9_]{20,}/g, prefix: /^github_pat_/ },
  { id: "gitlab", pattern: /gl(?:pat|dt|rtr?|cbt|ptt|ft|agent|wt|oas|soat|ffct)-[0-9A-Za-z_-]{20,}(?:\.[0-9A-Za-z_-]+)*/g, prefix: /^gl\w+-/ },
  { id: "npm", pattern: /npm_[A-Za-z0-9]{36,}/g, prefix: /^npm_/ },
  { id: "pypi", pattern: /pypi-AgE[A-Za-z0-9_-]{50,}/g, prefix: /^pypi-/ },
  // A chave de acesso (`bak_`) e a de dispositivo (`bdk_`) do produto: 43 caracteres de base64url. Nao vale depois de letra,
  // digito, `_` ou `-` (`users_bak_2024_...`, `devops_...`); o corpo e uma classe so, sem retrocesso.
  { id: "braid_key", pattern: new RegExp(`${AFTER_SEPARATOR}(?:bak|bdk)_[A-Za-z0-9_-]{43,}`, "g"), prefix: /^b[ad]k_/ },
  // O token de conta de servico do 1Password: `ops_` e o JSON em base64url, bem mais longo que 50 caracteres.
  { id: "onepassword", pattern: new RegExp(`${AFTER_SEPARATOR}ops_[A-Za-z0-9_-]{50,}`, "g"), prefix: /^ops_/ },
  { id: "ai_memory", pattern: /(?:aim|ams|amk)_[A-Za-z0-9_-]{40,}/g, prefix: /^\w{3}_/ },
  { id: "aws", pattern: /(?:(?<![A-Za-z0-9])|(?<=%[0-9A-Fa-f]{2}))(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/g, prefix: /^\w{4}/ },
  { id: "google", pattern: /AIza[A-Za-z0-9_-]{30,}/g, prefix: /^AIza/ },
  { id: "gemini", pattern: /AQ\.Ab[A-Za-z0-9_-]{30,}/g, prefix: /^AQ\.Ab/ },
  { id: "google_oauth", pattern: /(?<![A-Za-z0-9/])1\/\/[0-9A-Za-z_-]{20,}/g, prefix: /^1\/\// },
  { id: "meta", pattern: /(?<![A-Za-z0-9])EAA[A-Za-z0-9]{20,}/g, prefix: /^EAA/ },
  { id: "telegram", pattern: /(?<![A-Za-z0-9_])\d{6,10}:(?:AA[A-Za-z0-9_-]{30,}|[A-Za-z0-9_-]{34,35})(?![A-Za-z0-9_])/g, prefix: /^\d+:/ },
  { id: "ghl", pattern: /pit-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, prefix: /^pit-/ },
  { id: "slack", pattern: /xox[abeoprs]-[A-Za-z0-9-]{10,}/g, prefix: /^xox\w-/ },
  { id: "slack_app", pattern: /xapp-[A-Za-z0-9-]{10,}/g, prefix: /^xapp-/ },
  { id: "jwt", pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g },
  { id: "base64_json", pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_\-+/]{40,}={0,2}/g },
];

function tokenDetector({ id, pattern, prefix }: TokenPattern, group: Detector["group"]): Detector {
  return {
    id: group === "refuse" ? id : `${id}_any`,
    group,
    find(text) {
      const found: Finding[] = [];
      for (const match of text.matchAll(pattern)) {
        const token = match[0];
        if (group === "refuse" && prefix && isExampleToken(token, token.replace(prefix, ""))) continue;
        found.push(finding("api_key", match.index, token.length));
      }
      return found;
    },
  };
}

const BEARER = /(?<![A-Za-z])bearer[ \t]+([A-Za-z0-9._+/=-]{16,})/gi;

function bearerDetector(group: Detector["group"]): Detector {
  return {
    id: group === "refuse" ? "bearer" : "bearer_any",
    group,
    find(text) {
      const found: Finding[] = [];
      for (const match of text.matchAll(BEARER)) {
        const value = match[1] ?? "";
        if (group === "refuse" && !(/\d/.test(value) && !isExampleToken(value, value) && !isPlaceholder(value))) continue;
        found.push(finding("api_key", match.index + match[0].length - value.length, value.length));
      }
      return found;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Endereco com senha

const URL_CREDENTIALS = /[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@?#"']{0,256}:([^\s/"']{1,256})@/gi;

const urlCredentials: Detector = {
  id: "url_credentials",
  group: "refuse",
  find(text) {
    const found: Finding[] = [];
    for (const match of text.matchAll(URL_CREDENTIALS)) {
      const password = match[1] ?? "";
      if (isPlaceholder(password) || /^(?:\$|%\w+%$)/.test(password) || /^[A-Z]+(?:_[A-Z]+)+$/.test(password)) continue;
      found.push(finding("url_credentials", match.index, match[0].length));
    }
    return found;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// `nome=valor` e `nome: valor`

const ASSIGNMENT = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]+)(?:\\*["'`])?[ \t]*(=>|:=|=(?!=)|:)[ \t]*/g;
const SECRET_NAME =
  /(?:password|passwd|pwd|passphrase|senha|secret[_-]?key[_-]?base|(?:api|auth|access|secret|security|private|session|refresh|client|consumer|subscription|app|bearer|signing|encryption|master)[_-]?(?:key|token|secret)(?:[_-]?id)?|accountkey|apikey|authtoken|authorization|authentication|credentials?|[_-](?:token|secret|pepper|salt))$/i;
/** Tokens de paginacao e de protecao de formulario nao sao credencial. */
const NOT_A_SECRET = /(?:next|continuation|page|sync|csrf|idempotency|cancellation)[_-]?token$/i;
/** Os sufixos de variavel de ambiente que so a mascara esconde, alem de `SECRET_NAME`. */
const ENVIRONMENT_NAME = /^[A-Z][A-Z0-9_]*_(?:KEY|KEY_ID|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|PASSPHRASE|SIGNING_KEY|PEPPER|SALT)$/;
/** Sob o nome solto `token`, so um valor longo como uma credencial gerada. */
const BARE_TOKEN_MINIMUM = 32;

const VALUE_START = /(?:\\*(["'`]))?(?:(?:basic|bearer|digest|token|apikey)[ \t]+)?/iy;
const VALUE_UNTIL: Record<string, RegExp> = {
  '"': /[^"\\\r\n]{1,512}/y,
  "'": /[^'\\\r\n]{1,512}/y,
  "`": /[^`\\\r\n]{1,512}/y,
  "": /[^\s"'`\\,]{1,512}/y,
};

interface Assignment {
  name: string;
  environment: boolean;
  quoted: boolean;
  value: string;
  start: number;
}

function* assignments(text: string): Generator<Assignment> {
  for (const match of text.matchAll(ASSIGNMENT)) {
    const name = match[1] ?? "";
    const bare = name.toLowerCase() === "token";
    if (!bare && !SECRET_NAME.test(name) && !ENVIRONMENT_NAME.test(name)) continue;
    if (NOT_A_SECRET.test(name)) continue;
    const opening = at(VALUE_START, text, match.index + match[0].length);
    const quote = opening?.[1] ?? "";
    const start = match.index + match[0].length + (opening?.[0].length ?? 0);
    let value = at(VALUE_UNTIL[quote] as RegExp, text, start)?.[0] ?? "";
    if (!quote) value = trimEnd(value, ".;:)]}");
    if (!value || (bare && value.length < BARE_TOKEN_MINIMUM)) continue;
    const environment = match[2] === "=" && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(name);
    yield { name, environment, quoted: quote !== "", value, start };
  }
}

/** Sem uma expressao ancorada no fim, que custaria quadrado numa sequencia longa de pontuacao. */
function trimEnd(value: string, characters: string): string {
  let end = value.length;
  while (end > 0 && characters.includes(value[end - 1] as string)) end -= 1;
  return value.slice(0, end);
}

const assignmentKind = (name: string): SensitiveKind => (/password|passwd|pwd|passphrase|senha/i.test(name) ? "password" : "api_key");

const assigned: Detector = {
  id: "assignment",
  group: "refuse",
  find(text) {
    const found: Finding[] = [];
    for (const { name, environment, quoted, value, start } of assignments(text)) {
      if (!SECRET_NAME.test(name) && name.toLowerCase() !== "token") continue;
      // Um texto de tela entre aspas ("Digite sua senha") nao e um valor.
      if (quoted && !environment && /\s/.test(value)) continue;
      if (looksAssignedSecret(value, { environment, quoted })) found.push(finding(assignmentKind(name), start, value.length));
    }
    return found;
  },
};

const assignedAny: Detector = {
  id: "assignment_any",
  group: "mask",
  find(text) {
    const found: Finding[] = [];
    for (const { name, quoted, value, start } of assignments(text)) {
      const environment = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(name);
      if (quoted && !environment && /\s/.test(value)) continue;
      if (value.length < (environment ? 1 : 8) || isPlaceholder(value) || isReference(value)) continue;
      found.push(finding(assignmentKind(name), start, value.length));
    }
    return found;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Cartao e CPF

const DIGIT_RUN = /(?<![\p{L}\p{N}])\d+(?:[   -]\d+)*/gu;
/** Os agrupamentos com que um cartao se escreve. */
const CARD_GROUPS = ["4,4,4,4", "4,4,4,4,1", "4,4,4,4,2", "4,4,4,4,3", "4,4,4,1", "4,6,5", "4,6,4"];
/** Uma sequencia tao longa de grupos de quatro e outra coisa (a chave de uma nota fiscal), nao um cartao. */
const TOO_MANY_GROUPS = 6;

const card: Detector = {
  id: "card",
  group: "refuse",
  find(text) {
    const found: Finding[] = [];
    for (const run of text.matchAll(DIGIT_RUN)) {
      const groups = [...run[0].matchAll(/\d+/g)].map((group) => ({ digits: group[0], start: run.index + group.index }));
      // Quantos grupos de quatro seguidos contem cada grupo.
      const fours: number[] = [];
      for (let from = 0; from < groups.length; ) {
        let to = from;
        while (to < groups.length && groups[to]?.digits.length === 4) to += 1;
        for (let index = from; index < to; index += 1) fours[index] = to - from;
        from = Math.max(to, from + 1);
      }
      for (let index = 0; index < groups.length; index += 1) {
        if ((fours[index] ?? 0) >= TOO_MANY_GROUPS) continue;
        const group = groups[index];
        if (!group) break;
        const window = groups.slice(index, index + 5);
        for (let size = 1; size <= window.length; size += 1) {
          const slice = window.slice(0, size);
          if (size > 1 && !CARD_GROUPS.includes(slice.map((group) => group.digits.length).join(","))) continue;
          const digits = slice.map((group) => group.digits).join("");
          if (digits.length < 13 || digits.length > 19 || !isCardNumber(digits)) continue;
          const last = slice[size - 1] ?? group;
          found.push({ kind: "card", start: group.start, end: last.start + last.digits.length });
          index += size - 1;
          break;
        }
      }
    }
    return found;
  },
};

const FORMATTED_CPF = /(?<!\d)\d{3}\.\d{3}\.\d{3}[-. ]?\d{2}(?!\d)/g;
const CPF_WORD = /(?<!\p{L})cpfs?(?!\p{L})/giu;
/** Onze digitos soltos: nem parte de um codigo, de um endereco ou de um numero maior. */
const BARE_CPF = /(?<![\p{L}\p{N}_/+#=.-])\d{11}(?![\p{L}\p{N}_/-]|\.\d)/gu;
const LOOSE_CPF = /(?<!\d)\d{3}[. ]?\d{3}[. ]?\d{3}[-. /]?\d{2}(?!\d)/;

const cpf: Detector = {
  id: "cpf",
  group: "refuse",
  find(text) {
    const found: Finding[] = [];
    const add = (value: string, start: number) => {
      if (isCpf(value.replace(/\D/g, ""))) found.push(finding("cpf", start, value.length));
    };
    for (const match of text.matchAll(FORMATTED_CPF)) add(match[0], match.index);
    // Sem pontuacao, onze digitos tambem sao um telefone: os digitos de controle separam um do outro (perto de um telefone em
    // cem passa por CPF, e no chat a pessoa pode enviar mesmo assim).
    for (const match of text.matchAll(BARE_CPF)) add(match[0], match.index);
    // Com espaco ou pontuacao trocada, so perto da palavra "CPF".
    for (const word of text.matchAll(CPF_WORD)) {
      const from = word.index + word[0].length;
      const match = LOOSE_CPF.exec(text.slice(from, from + 40));
      if (match) add(match[0], from + match.index);
    }
    return found;
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Frases com o valor junto ("minha senha é ...", "o PIN é ...", "código de verificação ...")

/** Quanto depois da palavra ("senha", "PIN") se procura o "é", o ":" ou o "=" que apresenta o valor. */
const PHRASE_REACH = 90;
/** Quantos "é"/"is" se olham por ocorrencia da palavra: sem limite, um texto so de "é" custaria caro. */
const PHRASE_CONNECTORS = 3;
const CONNECTOR = /:|=>|->|=(?!=)|(?<![\p{L}\p{N}])(?:é|eh|is|será|era|ficou)(?![\p{L}\p{N}])/giu;
/** O fim da frase entre a palavra e o conector: o que vem depois ja nao e dela. */
const SENTENCE_END = /[?!]|\.(?:\s|$)|\n[ \t]*\n/;
const LEAD = /[ \t]*(?:(?:essa|esta|a seguinte|o seguinte|this|the following|agora)(?!\p{L})[ \t]*)?:?[ \t]*(?:\r?\n[ \t]*)?\*{0,2}/iuy;
const QUOTED_VALUE = /["“'`]([^"”'`\n]{1,128})["”'`]/y;
const BARE_VALUE = /[^\s"“”'`]{1,128}/y;
const SPACES = /[ \t]+/y;

interface Candidate {
  value: string;
  start: number;
  quoted: boolean;
  endsClause: boolean;
  /** O valor veio depois de "é" ou "is": e a pessoa dizendo, e nao um campo de um codigo. */
  spoken: boolean;
  /** O valor vem colado na palavra, sem "é" nem ":". */
  immediate: boolean;
}

function valueAt(text: string, position: number): Omit<Candidate, "spoken" | "immediate"> | undefined {
  const quoted = at(QUOTED_VALUE, text, position);
  if (quoted) return { value: quoted[1] ?? "", start: position + 1, quoted: true, endsClause: true };
  const raw = at(BARE_VALUE, text, position)?.[0];
  if (!raw) return undefined;
  const value = trimEnd(raw, ".,;:!?)]}*");
  const after = text.slice(position + raw.length, position + raw.length + 8).trimStart();
  const newline = /^[ \t]*(?:\r?\n|$)/.test(text.slice(position + raw.length, position + raw.length + 8));
  const endsClause = /[.;!?]/.test(raw.slice(value.length)) || newline || /^[.;!?]/.test(after);
  return value ? { value, start: position, quoted: false, endsClause } : undefined;
}

/** Os valores que podem estar sendo apresentados depois de cada ocorrencia da palavra. */
function* candidates(text: string, word: RegExp): Generator<Candidate> {
  for (const match of text.matchAll(word)) {
    const after = match.index + match[0].length;
    const spaces = at(SPACES, text, after)?.[0].length;
    const immediate = spaces ? valueAt(text, after + spaces) : undefined;
    if (immediate) yield { ...immediate, spoken: false, immediate: true };
    const reach = text.slice(after, after + PHRASE_REACH);
    let tried = 0;
    for (const connector of reach.matchAll(CONNECTOR)) {
      if (tried++ === PHRASE_CONNECTORS || SENTENCE_END.test(reach.slice(0, connector.index))) break;
      const symbol = !/^\p{L}/u.test(connector[0]);
      const from = after + connector.index + connector[0].length;
      const value = valueAt(text, from + (at(LEAD, text, from)?.[0].length ?? 0));
      if (value) yield { ...value, spoken: !symbol, immediate: false };
      // Depois de um ":" ou "=" vem o valor daquele campo: o que houver adiante ("port: 5432") e de outro.
      if (symbol) break;
    }
  }
}

interface Phrase {
  id: string;
  kind: SensitiveKind;
  word: RegExp;
  /** O trecho do candidato que e o valor, ou `undefined` quando nao e um. */
  accept(candidate: Candidate): string | undefined;
}

// "/" antes ou "@" depois e um pedaco de endereco (`usuario:senha@host`), que e de outro padrao. A palavra dentro de uma marca
// (`[REDACTED:password]`) e a marca, nao uma frase: mascarar de novo um texto ja mascarado nao muda nada.
const words = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}_./$-])(?<!\\[REDACTED:)(?:${alternatives})(?![\\p{L}\\p{N}_@])`, "giu");

const digits = (candidate: Candidate, pattern: RegExp) => pattern.exec(candidate.value)?.[0];

const PHRASES: readonly Phrase[] = [
  {
    id: "password_phrase",
    kind: "password",
    word: words("senhas?|passwords?|passwd|passphrase|passcode|pwd"),
    accept({ value, quoted, endsClause, spoken, immediate }) {
      if (immediate) {
        const strict = value.length >= 6 && /\d/.test(value) && (/[\p{L}!@#$%^&*+=?~]/u.test(value) || /^\d+$/.test(value));
        return strict && looksLikePassword(value, { quoted, endsClause }) ? value : undefined;
      }
      if (quoted && !spoken && /\s/.test(value)) return undefined;
      return looksLikePassword(value, { quoted, endsClause }) ? value : undefined;
    },
  },
  { id: "pin_phrase", kind: "pin", word: words("pin"), accept: (candidate) => digits(candidate, /^\d{4,8}(?![\p{L}\d])/u) },
  {
    id: "code_phrase",
    kind: "verification_code",
    word: words(
      "c[óo]digos?[ \\t]+(?:de[ \\t]+)?(?:verifica[çc][ãa]o|seguran[çc]a|autentica[çc][ãa]o|confirma[çc][ãa]o|acesso|valida[çc][ãa]o|ativa[çc][ãa]o|recupera[çc][ãa]o|2fa|sms)" +
        "|c[óo]digo[ \\t]+do[ \\t]+(?:sms|whatsapp|banco|autenticador)" +
        "|(?:verification|security|authentication|confirmation|login|recovery|sms)[ \\t]+code" +
        "|one[- ]time[ \\t]+(?:code|password|passcode)|otp|2fa(?:[ \\t]+code)?|token[ \\t]+do[ \\t]+banco",
    ),
    accept(candidate) {
      // "381 552": o codigo escrito em duas metades tem o espaco, entao o valor lido so traz a primeira.
      return digits(candidate, /^(?:\d{3}-\d{3}|\d{4,10})(?![\p{L}\d])/u);
    },
  },
  { id: "cvv_phrase", kind: "card", word: words("cvv2?|cvc"), accept: (candidate) => digits(candidate, /^\d{3,4}(?![\p{L}\d])/u) },
  {
    id: "key_phrase",
    kind: "api_key",
    word: words("api[ \\t-]?key|chave[ \\t]+(?:de[ \\t]+)?(?:api|acesso|secreta)|chave[ \\t]+da[ \\t]+api|secret[ \\t]+key|client[ \\t]+secret|access[ \\t]+key|token"),
    accept: ({ value, immediate }) => (looksLikeKey(value, immediate ? 20 : 12) ? value : undefined),
  },
];

const phrases: readonly Detector[] = PHRASES.map(({ id, kind, word, accept }) => ({
  id,
  group: "refuse" as const,
  find(text: string) {
    const found: Finding[] = [];
    for (const candidate of candidates(text, word)) {
      const value = accept(candidate);
      if (value) found.push(finding(kind, candidate.start, value.length));
    }
    return found;
  },
}));

/** O valor antes da palavra: "4821 é o meu PIN", "739182 é o código de verificação". */
const VALUE_FIRST =
  /(?<!\d)(\d{4,8})[ \t]+(?:é|is)[ \t]+(?:(?:o|a|meu|minha|my|the|seu|sua)[ \t]+){0,2}(pin|senha|password|c[óo]digo de verifica[çc][ãa]o|verification code)(?![\p{L}\p{N}])/giu;

const valueFirst: Detector = {
  id: "value_first",
  group: "refuse",
  find(text) {
    return [...text.matchAll(VALUE_FIRST)].map((match) => {
      const word = (match[2] ?? "").toLowerCase();
      const kind: SensitiveKind = word === "pin" ? "pin" : word === "senha" || word === "password" ? "password" : "verification_code";
      return finding(kind, match.index, (match[1] ?? "").length);
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// Caminhos de pasta de credencial: so a mascara

const WORD = /[^\s"'`]+/g;
const CREDENTIAL_FOLDER = /[\\/](?:\.(?:ssh|aws|kube|gnupg)|\.config[\\/]gcloud)(?![\w.-])/i;

const credentialPath: Detector = {
  id: "credential_path",
  group: "mask",
  find(text) {
    const found: Finding[] = [];
    for (const match of text.matchAll(WORD)) {
      if (CREDENTIAL_FOLDER.test(match[0])) found.push(finding("credential_path", match.index, match[0].length));
    }
    return found;
  },
};

/** Na ordem em que respondem: o primeiro do grupo `refuse` que achar da o tipo da recusa. */
export const DETECTORS: readonly Detector[] = [
  privateKey,
  ...TOKEN_PATTERNS.map((token) => tokenDetector(token, "refuse")),
  bearerDetector("refuse"),
  urlCredentials,
  card,
  cpf,
  assigned,
  ...phrases,
  valueFirst,
  privateKeyBlock,
  ...TOKEN_PATTERNS.map((token) => tokenDetector(token, "mask")),
  bearerDetector("mask"),
  assignedAny,
  credentialPath,
];

/**
 * Os segredos de formato conhecido, o que sai de um registro (spec #534): a chave privada, as chaves e os tokens com o formato
 * do fabricante, o `Bearer`, a senha num endereco e o `nome=valor` cujo nome diz que ali vai um segredo. Ficam de fora o que o
 * app precisa mostrar (cartao, CPF, caminhos) e o que so uma frase revela ("a senha e ..."). Um exemplo (`sk-xxxx`) nao e
 * segredo. Num texto em JSON, o valor sem aspas de uma chave entre aspas e um numero, e fica.
 */
const JSON_KEY_BEFORE = /["'`]\\*[ \t]*:[ \t]*$/;
const assignedInRecord: Detector = {
  id: "assignment_record",
  group: "refuse",
  find(text) {
    return assigned.find(text).filter(({ start, end }) => !(/^-?\d+$/.test(text.slice(start, end)) && JSON_KEY_BEFORE.test(text.slice(Math.max(0, start - 16), start))));
  },
};

export const SECRET_DETECTORS: readonly Detector[] = [
  privateKey,
  ...TOKEN_PATTERNS.map((token) => tokenDetector(token, "refuse")),
  bearerDetector("refuse"),
  urlCredentials,
  assignedInRecord,
  privateKeyBlock,
];
