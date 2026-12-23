import { NextResponse, type NextRequest } from "next/server";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { documentPolicy } from "@/lib/security/security-headers";
import { ACCESS_TOKEN_COOKIE, SHARE_TOKEN_COOKIE } from "@/lib/session/session-cookies";
import { fromKnownOrigin } from "@/lib/session/session-guard";

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/session")) return NextResponse.next();
  return pathname === "/api" || pathname.startsWith("/api/") ? forwardToApi(request) : renderPage(request);
}

/**
 * A pagina sai com um codigo novo na regra de scripts. O Next le o codigo da politica do PEDIDO e o escreve nos scripts que
 * renderiza; o `x-nonce` e para o script do tema (`app/layout.tsx`). Os dois cabecalhos sao sobrescritos: o que o navegador
 * mandou nao vale.
 */
function renderPage(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = documentPolicy({ nonce, dev: process.env.NODE_ENV !== "production" });
  const headers = new Headers(request.headers);
  headers.delete("content-security-policy-report-only");
  headers.set("content-security-policy", policy);
  headers.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

/** Metodos que mudam estado (e nao um GET/HEAD/OPTIONS de leitura). */
const stateChanging = (method: string) => !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());

function forwardToApi(request: NextRequest): NextResponse {
  // Um cookie de sessao so muda o estado a partir do proprio app (ou da extensao que o usa): a mesma origem conhecida das
  // rotas de sessao. Leitura (SSE inclusive) e pedido sem cookie seguem sem Origin.
  if (stateChanging(request.method) && (request.cookies.get(ACCESS_TOKEN_COOKIE)?.value || request.cookies.get(SHARE_TOKEN_COOKIE)?.value)) {
    if (!fromKnownOrigin(request, { extension: true })) return NextResponse.json({ code: "forbidden_origin" }, { status: 403 });
  }
  const headers = new Headers(request.headers);
  headers.delete("authorization");
  const accessToken = request.cookies.get(ACCESS_TOKEN_COOKIE)?.value;
  headers.delete(SHARE_TOKEN_HEADER);
  if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  else {
    // Visitante do link da agenda. Entrar na conta apaga este cookie, entao ele nao esconde uma sessao a renovar.
    const shareToken = request.cookies.get(SHARE_TOKEN_COOKIE)?.value;
    if (shareToken) headers.set(SHARE_TOKEN_HEADER, shareToken);
  }
  return NextResponse.next({ request: { headers } });
}

// Todo pedido, inclusive o prefetch (que pode virar a pagina). Fora ficam os arquivos do build e a rota dos avisos, que e
// aberta: para quem passa pelo proxy o Next guarda o corpo inteiro (ate 10 MB) antes de a rota ler.
export const config = { matcher: "/((?!_next/|api/csp-report$).*)" };
