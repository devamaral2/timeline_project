/**
 * Os cabeçalhos de segurança que o Next manda em toda resposta (`next.config.ts`).
 * HSTS fica de fora: quem o envia é a Cloudflare, na frente do app.
 *
 * Também não há `Permissions-Policy`: a voz usa o microfone e o player do YouTube
 * pede as próprias permissões, e uma lista errada os desligaria sem aviso.
 */

interface Header {
  key: string;
  value: string;
}

/** Vale de verdade: nada daqui limita o que a tela carrega. */
const ENFORCED_POLICY = [
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/**
 * A política completa, só em modo de aviso: o navegador registra no console o que
 * bloquearia e não bloqueia nada. `unsafe-inline` cobre o script do tema e os que
 * o Next escreve na página; `img-src https:` cobre as imagens de uma nota, que
 * vêm de qualquer site.
 */
function reportOnlyPolicy(dev: boolean): string {
  return [
    "default-src 'self'",
    // Em desenvolvimento o React usa `eval` e o recarregamento usa WebSocket.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-src https://www.youtube.com",
  ].join("; ");
}

export function securityHeaders({ dev }: { dev: boolean }): Header[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Content-Security-Policy", value: ENFORCED_POLICY },
    { key: "Content-Security-Policy-Report-Only", value: reportOnlyPolicy(dev) },
  ];
}
