import { NextResponse, type NextRequest } from "next/server";

/**
 * A extensao do repo (`apps/extension`), que renova a sessao do navegador. O id sai da chave publica fixada no
 * `manifest.json` dela, entao e o mesmo em qualquer maquina; um teste confere que os dois continuam iguais.
 */
const EXTENSION_ORIGIN = "chrome-extension://mbcgppapihocldielonkhgocecldgaig";

interface Accepts {
  /** A extensao tambem pode pedir esta mudanca. */
  extension?: boolean;
}

/**
 * Toda mudanca em `/api/session/*` passa por aqui (ADR 0083): so o proprio app (ou a extensao, onde a rota deixa) e so
 * com corpo JSON. Um formulario ou uma pagina de outro endereco nao mexe na sessao de quem a abriu.
 */
export function sessionChange<Response extends NextResponse>(
  handler: (request: NextRequest, body: unknown) => Promise<Response>,
  accepts: Accepts = {},
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    if (!fromKnownOrigin(request, accepts)) return NextResponse.json({ code: "forbidden_origin" }, { status: 403 });
    const body = await jsonBodyOf(request);
    if (body === undefined) return NextResponse.json({ code: "session_error" }, { status: 400 });
    return handler(request, body);
  };
}

/**
 * A origem do app e o nome pelo qual o navegador o chamou (`Host`): vale em `localhost`, atras do Caddy e em producao,
 * sem configurar endereco nenhum. O esquema nao entra: atras do proxy o web so ve HTTP.
 */
export function fromKnownOrigin(request: Pick<NextRequest, "headers">, { extension }: Accepts = {}): boolean {
  const origin = request.headers.get("origin");
  if (extension && origin === EXTENSION_ORIGIN) return true;
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const { protocol, host: originHost } = new URL(origin);
    if (protocol !== "https:" && protocol !== "http:") return false;
    return originHost === new URL(`${protocol}//${host}`).host;
  } catch {
    return false;
  }
}

/** `undefined` quando o pedido nao traz um corpo JSON. */
async function jsonBodyOf(request: NextRequest): Promise<unknown> {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return undefined;
  try {
    return (await request.json()) as unknown;
  } catch {
    return undefined;
  }
}
