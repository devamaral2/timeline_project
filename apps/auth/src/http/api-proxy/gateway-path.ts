import { RequestValidationError } from "../validation";

/** Um separador de caminho escrito como escape: `/` (`%2f`) e `\` (`%5c`), em qualquer caixa. */
const ENCODED_SEPARATOR = /%(?:2f|5c)/i;

/** Um segmento do caminho que o cliente escreveu, ja decodificado uma vez, e que nao e um nome: ponto, separador ou controle. */
function unsafeSegment(segment: string): boolean {
  if (ENCODED_SEPARATOR.test(segment)) return true;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return true;
  }
  return decoded === "." || decoded === ".." || decoded.includes("\0") || decoded.includes("/") || decoded.includes("\\");
}

/**
 * O endereco que o gateway entrega a um servico interno, e o unico caminho que ele usa: a politica, o tratamento da tela do
 * computador, a lista das rotas de cada credencial e o encaminhamento leem o `pathname` deste URL.
 *
 * Um pedido cujo caminho tem segmento de ponto (`.`, `..`, tambem escrito como `%2e`), barra invertida, separador escrito como
 * escape, escape malformado ou byte nulo e recusado com 400, em vez de normalizado: o `URL` resolveria o `..` e o caminho
 * decidido seria diferente do que chegou. Os ids que o produto codifica (`%20`, `%3A`, acentos) passam como vieram, e um `%25`
 * segue literal (a API decodifica uma vez so). Um caminho que nao comeca por uma barra so, ou que muda o endereco de destino,
 * tambem e recusado.
 */
export function gatewayUrlOf(rawUrl: string | undefined, serviceUrl: string): URL {
  const raw = rawUrl ?? "";
  const path = raw.split(/[?#]/, 1)[0] ?? "";
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) throw new RequestValidationError();
  if (path.split("/").some(unsafeSegment)) throw new RequestValidationError();
  const url = new URL(raw, serviceUrl);
  if (url.origin !== new URL(serviceUrl).origin) throw new RequestValidationError();
  return url;
}
