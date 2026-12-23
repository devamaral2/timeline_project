import type { CustomField, CustomScalarField } from "@repo/contracts";
import { CURRENCY_UNITS } from "@repo/generative-ui/view";
import type { CustomTypeCandidate } from "../write/write-context";

/**
 * O pedido que pode ser um registro num tipo da pessoa (ADR 0074). O caminho rapido nao grava registro, e o modelo barato dele
 * nem sabe que os tipos existem: quem decide e este codigo, so sobre o texto do pedido e os tipos, antes de qualquer modelo.
 * Na duvida o pedido segue o agente de escrita, que tambem cria tarefa e nota: errar para esse lado so custa tempo. Por isso,
 * fora da agenda, basta um numero ou uma palavra do nome de um tipo.
 */

/** Sem acento e em minusculas, como o resto do caminho rapido compara. */
export const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** O nome inteiro, com cada palavra no singular ou no plural ("conta de luz" acha "contas de luz"). `name` ja dobrado. */
const named = (said: string, name: string) =>
  new RegExp(`(?<![a-z0-9])${name.trim().split(/\s+/).map((word) => `${escaped(word)}(?:s|es)?`).join("\\s+")}(?![a-z0-9])`).test(said);

/** A terminacao de plural, de nome ou de verbo: o que sobra e o radical ("escalada" e "escalei" -> "escal", "sessoes" -> "sess"). */
const ENDING = /(?:amentos?|imentos?|acoes|acao|ados?|adas?|idos?|idas?|agens|agem|uras?|ando|endo|indo|aram|eram|iram|amos|emos|imos|oes|aes|ao|ar|er|ir|ei|ou|eu|iu|as|es|os|a|e|i|o|s)$/;
const stemOf = (word: string) => {
  const stem = word.replace(ENDING, "");
  return stem.length >= 3 ? stem : word;
};
const wordsOf = (text: string) => text.match(/[a-z]+/g) ?? [];
/** As palavras de ligacao de um nome, que nao o citam. */
const LINKING = new Set(["para", "como", "sobre", "minha", "meus", "minhas", "pela", "pelo"]);

/** Se o pedido cita o tipo: o nome inteiro, ou o radical de uma palavra dele de quatro letras ou mais. Os dois ja dobrados. */
function cites(said: string, name: string): boolean {
  if (named(said, name)) return true;
  const stems = new Set(wordsOf(said).map(stemOf));
  return wordsOf(name).some((word) => word.length >= 4 && !LINKING.has(word) && stems.has(stemOf(word)));
}

/** Um horario ("as 9h", "das 14:00", "as 15 da tarde"): e da agenda, nao um dado de registro. */
const CLOCK = /(?<![a-z0-9])(?:as|das|ate as)\s+(?:[01]?\d|2[0-3])(?:\s*(?:h(?:[0-5]\d)?|:[0-5]\d|horas|hs)(?![a-z0-9])|(?=\s*(?:$|[.,;!?]|da manha|da tarde|da noite)))|(?<![\d/])\d{1,2}:\d{2}(?!\d)/g;

const MONEY = /(?:r\$|us\$|€|£)\s*\d|\d\s*(?:reais|real|dolar(?:es)?|euros?|libras?)(?![a-z])|\d,\d{2}(?!\d)/;
const DATE = /\d{1,2}\/\d{1,2}|\d{4}-\d{2}-\d{2}|\d{1,2} de (?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)/;
const DURATION = /\d\s*(?:h(?:\d{2})?|min|minutos?|horas?)(?![a-z0-9])/;

/** Quem manda marcar, mudar ou lembrar fala da agenda: a data e a duracao dali sao o quando do compromisso. */
const SCHEDULING = /(?<![a-z0-9])(?:marca|marcar|marque|remarca|remarcar|desmarca|desmarcar|agenda|agendar|agende|adia|adiar|cancela|cancelar|lembra|lembrar|lembre|lembrete)(?![a-z0-9])/;
/** O que ainda vai acontecer, ou se repete: tambem e da agenda. */
const AHEAD = /(?<![a-z0-9])(?:amanha|que vem|proxim[ao]|toda|todo)(?![a-z0-9])/;

/** O verbo de quem guarda um registro. */
const SAVE_VERB = "(?:guarda|guardar|guarde|registra|registrar|registre|salva|salvar|salve|lanca|lancar|lance|adiciona|adicionar|adicione)";
const SAVES = new RegExp(`(?<![a-z0-9])${SAVE_VERB}(?![a-z0-9])`);
/** "guarda a de dezembro", "registra mais uma", "anota outra": o objeto esta na conversa. */
const SAME_AS_BEFORE = new RegExp(`(?<![a-z0-9])(?:${SAVE_VERB}|anota|anotar|anote)(?:\\s+(?:ai|tambem|agora))?\\s+(?:(?:a|o|as|os)\\s+(?:de|do|da)|mais\\s+(?:um|uma|esse|essa)|outr[oa]s?)(?![a-z0-9])`);

/**
 * De que especie e o dado deste campo que o pedido traz (dinheiro, uma unidade, data, duracao ou o nome do campo com um numero).
 * Dois campos da mesma especie contam como um: um so valor em reais nao vale por dois.
 */
function evidenceOf(said: string, field: CustomScalarField | CustomField): string | undefined {
  if (field.type === "number" && field.unit) {
    const unit = fold(field.unit);
    if (CURRENCY_UNITS.has(field.unit)) {
      if (MONEY.test(said)) return "money";
    } else if (new RegExp(`\\d\\s*${escaped(unit)}(?![a-z0-9])`).test(said)) return `unit:${unit}`;
  }
  if (field.type === "date" && DATE.test(said)) return "date";
  if (field.type === "duration" && DURATION.test(said)) return "duration";
  return named(said, fold(field.label)) ? `label:${fold(field.label)}` : undefined;
}

/** As especies que um compromisso tambem tem: o dia e quanto dura. */
const WHEN = ["date", "duration"];

/** As especies de dado dos campos de um tipo que o pedido traz, com os campos das listas. */
function dataSaid(said: string, fields: readonly CustomField[]): Set<string> {
  const all = fields.flatMap((field) => (field.type === "list" ? [field, ...field.fields] : [field]));
  return new Set(all.map((field) => evidenceOf(said, field)).filter((found) => found !== undefined));
}

/** Se o pedido pode ser um registro num dos tipos da pessoa; sem tipos, nunca. */
export function mayBeOwnRecord(message: string, types: readonly Pick<CustomTypeCandidate, "name" | "fields">[]): boolean {
  if (types.length === 0) return false;
  const written = fold(message);
  const said = written.replace(CLOCK, " ");
  // "guarda a de dezembro": o que se guarda esta na conversa, que so o agente de escrita le.
  if (SAME_AS_BEFORE.test(said)) return true;
  const saves = SAVES.test(said);
  const scheduling = !saves && SCHEDULING.test(said);
  const inAgenda = scheduling || (!saves && (AHEAD.test(said) || said !== written));
  const numbered = /\d/.test(said);
  if (!inAgenda) return numbered || types.some((type) => cites(said, fold(type.name)));
  // No pedido de agenda o numero e o nome sao os do compromisso ("marca escalada sabado as 9h"): so um dado do tipo o tira dai.
  if (!numbered) return false;
  return types.some((type) => {
    const data = dataSaid(said, type.fields);
    if (scheduling) for (const when of WHEN) data.delete(when);
    // Varios valores que cabem nos campos de um mesmo tipo, ou uma medida do tipo dito pelo nome.
    return data.size >= 2 || (named(said, fold(type.name)) && [...data].some((found) => !WHEN.includes(found)));
  });
}

/**
 * Se o pedido fala mesmo de um dos tipos: cita o nome, ou traz um dado que cabe nos campos dele. `mayBeOwnRecord` aceita
 * qualquer numero, porque ali errar so custa tempo; aqui a resposta e uma recusa, e "comprar 3 livros" nao pode cair nela.
 */
export function speaksOfOwnType(message: string, types: readonly Pick<CustomTypeCandidate, "name" | "fields">[]): boolean {
  const said = fold(message).replace(CLOCK, " ");
  return types.length > 0 && (SAME_AS_BEFORE.test(said) || types.some((type) => cites(said, fold(type.name)) || (/\d/.test(said) && dataSaid(said, type.fields).size > 0)));
}
