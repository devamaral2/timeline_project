import { NextResponse, type NextRequest } from "next/server";
import { SHARE_TOKEN_HEADER } from "@repo/contracts/share-link";
import { ACCESS_TOKEN_COOKIE, SHARE_TOKEN_COOKIE } from "@/lib/session/session-cookies";

export function proxy(request: NextRequest): NextResponse {
  if (request.nextUrl.pathname.startsWith("/api/session")) return NextResponse.next();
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

export const config = { matcher: "/api/:path*" };
