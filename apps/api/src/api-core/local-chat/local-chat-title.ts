import { requestTitleOf } from "../requests/compat";

/** O tamanho do titulo por codigo: o corte cai numa fronteira de palavra a esta distancia do comeco, ou antes. */
export const CHAT_TITLE_CHARS = 40;

// Cada item e uma saudacao ou formula de cortesia que so sai do COMECO da mensagem. As mais longas vem primeiro, para
// "pode me ajudar a" sair inteira antes de "pode". `(?![\p{L}\d])` impede cortar o comeco de uma palavra ("poderosa").
const OPENERS = [
  "e a[ií]", "tudo bem(?: com voc[êe])?", "td bem", "tudo certo",
  "bom dia", "boa tarde", "boa noite", "ol[áa]", "oie?", "opa", "hey", "hello", "hi",
  "por favor", "pfv?", "por gentileza", "por obsequio", "se puder", "se possível", "se possivel",
  "(?:voc[êe]|vc|c[êe]) (?:pode|poderia|consegue) (?:me )?(?:ajudar a|ajudar com)", "(?:voc[êe]|vc|c[êe]) (?:pode|poderia|consegue)",
  "(?:pode|poderia|consegue) (?:me )?(?:ajudar a|ajudar com)", "pode|poderia|consegue",
  "me (?:ajuda|ajude|ajudar) (?:a|com)", "me (?:ajuda|ajude)",
  "(?:eu )?(?:queria|quero|gostaria|preciso) que (?:voc[êe]|vc|c[êe])", "(?:eu )?gostaria de", "(?:eu )?queria", "(?:eu )?preciso de ajuda para",
  "(?:voc[êe]|vc) poderia",
].join("|");

const SEPARATORS = String.raw`[\s,.;:!?…\-–—]*`;
const OPENER = new RegExp(String.raw`^(?:${OPENERS})(?![\p{L}\d])${SEPARATORS}`, "iu");
const COMMAND = new RegExp(String.raw`^/[\p{L}\d_-]*${SEPARATORS}`, "u");
const TRAILING = /[\s,.;:!?…\-–—]+$/u;

/**
 * O titulo da conversa feito so por codigo, a partir da primeira mensagem: sem o comando do comeco (`/modelo`,
 * `/model`), sem saudacoes nem formulas de cortesia do comeco, sem a pontuacao do fim, com a primeira letra
 * maiuscula e cortado em `CHAT_TITLE_CHARS` numa fronteira de palavra, com "…". Texto vazio quando nao sobra nada
 * (a mensagem era so saudacao): quem chama usa o comeco da mensagem.
 *
 * E o nome provisorio da conversa, na hora em que ela nasce; o modelo o melhora depois de um turno que deu certo.
 */
export function chatTitleOf(text: string): string {
  let rest = text.replace(/\s+/g, " ").trim();
  for (;;) {
    const stripped = rest.replace(COMMAND, "").replace(OPENER, "");
    if (stripped === rest) break;
    rest = stripped;
  }
  rest = rest.replace(TRAILING, "");
  if (!rest) return "";
  const capitalised = rest.charAt(0).toLocaleUpperCase("pt-BR") + rest.slice(1);
  return truncateAtWord(capitalised, CHAT_TITLE_CHARS);
}

function truncateAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  // Se o proximo caractere e espaco, a cabeca ja termina numa palavra inteira.
  const cut = text.charAt(max) === " " ? head : head.slice(0, Math.max(head.lastIndexOf(" "), 0)) || head;
  return `${cut.replace(TRAILING, "")}…`;
}

/**
 * O nome provisorio da conversa local: o titulo por codigo da primeira mensagem e, se a mensagem era so saudacao ou
 * comando e nao sobrou nada, o comeco dela, numa linha (`requestTitleOf`, a mesma regra dos outros pedidos).
 */
export function localChatTitleOf(text: string): string {
  return chatTitleOf(text) || requestTitleOf(text);
}
