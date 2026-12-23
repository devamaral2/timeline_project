/**
 * O texto que chega aos pedacos (a resposta do modelo ao vivo): um segredo partido entre dois pedacos nao pode sair em claro. Todo
 * segredo de formato conhecido e uma corrida sem espacos, menos a chave privada, entao basta segurar a ultima corrida (e o bloco
 * de chave que ainda esta aberto) e conferir o resto junto do fim do que ja saiu, onde esta o `Bearer` ou o `nome=` que o anuncia.
 * O que se segura tem teto, e `flush` solta tudo.
 */
import { KEY_FOOTER, KEY_HEADER } from "./detectors";
import { replaceSpans, type Sanitized, secretSpans } from "./record";

/** O maximo que se segura: maior que um bloco de chave privada. */
export const STREAM_HOLD_MAX_CHARS = 16_000;
/** O que fica quando o teto estoura: maior que um token comum. */
const FORCED_TAIL_CHARS = 2_000;
/** Quanto do que ja saiu volta a ser lido junto do que chega. */
const CONTEXT_CHARS = 256;

const SPACE = /\s/;

/** A mascara por valor exato de quem chama, que roda antes e segura o seu proprio rabo. */
export interface ExactMask {
  text(value: string): string;
  /** Quantos caracteres do fim de `value` podem ser o comeco de um valor carregado. */
  holdback(value: string): number;
}

export interface SecretStream {
  push(delta: string): void;
  /** Quantos caracteres chegaram desde a ultima soltura: quem escreve solta a cada tanto deles. */
  readonly fresh: number;
  /** O que ja se pode mostrar (pode ser vazio). */
  release(): Sanitized<string>;
  /** O texto acabou: tudo o que sobrou sai. */
  flush(): Sanitized<string>;
}

/** Um cabecalho de chave que ainda esta chegando: os espacos dele nao o partem. */
const PARTIAL_KEY_HEADER = /-----BEGIN [A-Z0-9 ]{0,60}-{0,4}$/;

/** Onde comeca o ultimo cabecalho de chave privada ainda sem o fim; -1 se nao ha. */
function openKeyAt(text: string): number {
  const found = text.slice(-80).search(PARTIAL_KEY_HEADER);
  const partial = found === -1 ? -1 : Math.max(0, text.length - 80) + found;
  let open = -1;
  for (const header of text.matchAll(KEY_HEADER)) open = header.index;
  if (open === -1) return partial;
  KEY_FOOTER.lastIndex = open;
  const closed = KEY_FOOTER.test(text);
  KEY_FOOTER.lastIndex = 0;
  // O mais antigo dos dois: a chave aberta segura tudo o que vem depois dela.
  return closed ? partial : open;
}

export function createSecretStream(exact?: ExactMask): SecretStream {
  let context = "";
  let pending = "";
  let fresh = 0;

  const release = (final: boolean): Sanitized<string> => {
    fresh = 0;
    if (exact) pending = exact.text(pending);
    const full = context + pending;
    const from = context.length;
    let cut = full.length;
    if (!final) {
      while (cut > from && !SPACE.test(full.charAt(cut - 1))) cut -= 1;
      const open = openKeyAt(full);
      if (open !== -1) cut = Math.max(from, Math.min(cut, open));
      const forced = full.length - cut > STREAM_HOLD_MAX_CHARS;
      if (forced) cut = full.length - FORCED_TAIL_CHARS;
      if (exact) cut = Math.min(cut, full.length - exact.holdback(pending));
    }
    if (cut <= from) return "" as Sanitized<string>;
    const spans = secretSpans(full);
    if (!final) {
      // Um segredo que atravessa o corte espera inteiro, salvo se esperar estouraria o teto.
      const across = spans.find((span) => span.start < cut && span.end > cut);
      if (across) {
        if (full.length - Math.max(from, across.start) <= STREAM_HOLD_MAX_CHARS) cut = Math.max(from, across.start);
        else cut = Math.min(across.end, full.length);
      }
    }
    const out = replaceSpans(full, spans, from, cut);
    context = final ? "" : full.slice(Math.max(0, cut - CONTEXT_CHARS), cut);
    pending = full.slice(cut);
    return out as Sanitized<string>;
  };

  return {
    push(delta) {
      pending += delta;
      fresh += delta.length;
    },
    get fresh() {
      return fresh;
    },
    release: () => release(false),
    flush: () => release(true),
  };
}
