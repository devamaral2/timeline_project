/** A mensagem do login quando a sessao acabou no meio do uso. O mobile usa o mesmo texto no chat (`session_expired`). */
export const SESSION_ENDED_MESSAGE = "Sua sessão acabou. Entre de novo para continuar.";

const NEXT_PARAM = "next";
const PLACEHOLDER_ORIGIN = "http://local.invalid";
const ENDED_PARAM = "sessao";
const ENDED_VALUE = "acabou";

/** O login de quem tentou abrir `destination` sem sessao; `ended` junta o aviso de sessao que acabou. */
export function loginPathFor(destination: string, ended: boolean): string {
  const params = new URLSearchParams({ [NEXT_PARAM]: destination });
  if (ended) params.set(ENDED_PARAM, ENDED_VALUE);
  return `/?${params.toString()}`;
}

export function sessionEndedNotice(search: string): string | null {
  return new URLSearchParams(search).get(ENDED_PARAM) === ENDED_VALUE ? SESSION_ENDED_MESSAGE : null;
}

/**
 * Para onde ir depois de entrar: o destino pedido, se for uma rota do proprio usuario neste site; senao a agenda
 * dele. Um endereco de outro site (`//host`, `/\host`, `https://...`) ou de outro usuario nunca vale.
 */
export function destinationAfterLogin(search: string, userId: string): string {
  const home = `/${userId}`;
  const next = new URLSearchParams(search).get(NEXT_PARAM);
  if (!next || hasUnsafeCharacter(next)) return home;
  // `/u1/../u2/x` e `/u1/%2e%2e/u2/x` passam pelo prefixo, mas o navegador os normaliza para a rota de outro usuario.
  const resolved = parseDestination(next);
  if (!resolved) return home;
  const own = resolved.origin === PLACEHOLDER_ORIGIN && (resolved.pathname === home || resolved.pathname.startsWith(`${home}/`));
  return own ? `${resolved.pathname}${resolved.search}${resolved.hash}` : home;
}

/** `new URL` lanca em enderecos malformados (`http://[`): quem navega depois do login cai na agenda em vez de quebrar. */
function parseDestination(next: string): URL | null {
  try {
    return new URL(next, PLACEHOLDER_ORIGIN);
  } catch {
    return null;
  }
}

/** Controle e barra invertida: o navegador os trata como `/` ou os descarta, e `/\\host` viraria outro site. */
function hasUnsafeCharacter(path: string): boolean {
  return [...path].some((char) => char === "\\" || char.charCodeAt(0) < 0x20);
}
