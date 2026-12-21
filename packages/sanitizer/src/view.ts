/**
 * O texto como os padroes o leem, com a posicao de cada pedaco no texto original: sem os caracteres que nao aparecem
 * (`Default_Ignorable_Code_Point` e controles), que serviriam para partir um valor ao meio, e com os acentos compostos
 * (NFC), para "é" digitado em duas partes casar igual. A mascara usa as posicoes para trocar o trecho no texto original.
 */

const INVISIBLE = /\p{Default_Ignorable_Code_Point}|(?![\t\n\r])\p{Cc}/u;
const MARK = /\p{M}/u;
/** O texto que ja nao tem nada a tirar nem a compor: a vista e ele mesmo. */
const PLAIN = /^[\t\n\r -~]*$/;

export interface View {
  readonly text: string;
  /** A posicao no original onde comeca o trecho que a unidade `index` da vista representa. */
  start(index: number): number;
  /** A posicao no original logo depois desse trecho. */
  end(index: number): number;
}

export function viewOf(input: string): View {
  if (PLAIN.test(input)) return { text: input, start: (index) => index, end: (index) => index + 1 };

  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let cluster = "";
  let from = 0;
  let to = 0;
  const flush = () => {
    if (!cluster) return;
    const composed = cluster.length === 1 ? cluster : cluster.normalize("NFC");
    parts.push(composed);
    for (let unit = 0; unit < composed.length; unit += 1) {
      starts.push(from);
      ends.push(to);
    }
    cluster = "";
  };

  let offset = 0;
  for (const char of input) {
    const at = offset;
    offset += char.length;
    if (INVISIBLE.test(char)) continue;
    if (cluster && MARK.test(char)) {
      cluster += char;
      to = offset;
      continue;
    }
    flush();
    cluster = char;
    from = at;
    to = offset;
  }
  flush();

  return {
    text: parts.join(""),
    start: (index) => starts[index] ?? input.length,
    end: (index) => ends[index] ?? input.length,
  };
}
