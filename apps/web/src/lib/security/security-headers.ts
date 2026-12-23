/**
 * Os cabeçalhos de segurança do web. Os iguais para todo pedido saem pelo `next.config.ts`; a regra de scripts da página leva
 * um código novo a cada pedido e sai pelo `proxy.ts`, por cima da que o `next.config.ts` escreveu.
 *
 * Não há `Permissions-Policy`: a voz usa o microfone e o player do YouTube pede as próprias permissões, e uma lista errada os
 * desligaria sem aviso.
 */

interface Header {
  key: string;
  value: string;
}

interface HeaderRule {
  source: string;
  has?: { type: "header"; key: string; value: string }[];
  headers: Header[];
}

/** Onde o navegador entrega o que bloqueou (ou bloquearia). A rota é `app/api/csp-report`. */
export const CSP_REPORT_PATH = "/api/csp-report";

/** O nome que liga o `report-to` das políticas ao endereço do `Reporting-Endpoints`. */
const REPORT_GROUP = "csp";

/** `report-to` é o formato novo; o `report-uri` fica para o navegador que só entende o antigo (o Firefox). */
const REPORTING = [`report-uri ${CSP_REPORT_PATH}`, `report-to ${REPORT_GROUP}`];

/** Vale de verdade em toda resposta: nada daqui limita o que a tela carrega. */
const BASE_POLICY = ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"];

/**
 * A política da página. Só roda script que leva o código deste pedido, e o que um desses carregar (`strict-dynamic`, que os
 * pedaços que o Next busca depois precisam). `'self'` só vale para o navegador que não conhece `strict-dynamic`. Não há
 * `'unsafe-inline'` para scripts; `'unsafe-eval'` é só em desenvolvimento, onde o React usa `eval`.
 */
export function documentPolicy({ nonce, dev }: { nonce: string; dev: boolean }): string {
  const scripts = `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`;
  return [...BASE_POLICY, scripts, ...REPORTING].join("; ");
}

/**
 * O resto da política, só em modo de aviso: o navegador avisa o que bloquearia e não bloqueia nada. Os scripts não entram
 * (são da política aplicada), e por isso não há `default-src`, que os puxaria junto. `img-src https:` cobre as imagens de uma
 * nota, que vêm de qualquer site; `style-src 'unsafe-inline'`, os atributos `style` da tela.
 */
function reportOnlyPolicy(dev: boolean): string {
  return [
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    // Em desenvolvimento o recarregamento usa WebSocket.
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-src https://www.youtube.com",
    ...REPORTING,
  ].join("; ");
}

function securityHeaders(dev: boolean): Header[] {
  return [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Reporting-Endpoints", value: `${REPORT_GROUP}="${CSP_REPORT_PATH}"` },
    { key: "Content-Security-Policy", value: [...BASE_POLICY, ...REPORTING].join("; ") },
    { key: "Content-Security-Policy-Report-Only", value: reportOnlyPolicy(dev) },
  ];
}

/**
 * Para o `headers()` do `next.config.ts`. O HTTPS termina na Cloudflare e chega aqui em HTTP, e o Traefik reescreve o
 * `X-Forwarded-Proto`: quem diz que o pedido público foi https é o `cf-visitor`, que a Cloudflare escreve na borda. Sem ela
 * (desenvolvimento, inclusive o Caddy da worktree) o cabeçalho não sai. Sem `includeSubDomains` e sem `preload`: os dois
 * valem para o domínio inteiro e são decisão do dono.
 */
export function headerRules({ dev }: { dev: boolean }): HeaderRule[] {
  return [
    { source: "/:path*", headers: securityHeaders(dev) },
    {
      source: "/:path*",
      has: [{ type: "header", key: "cf-visitor", value: '.*"scheme":\\s*"https".*' }],
      headers: [{ key: "Strict-Transport-Security", value: "max-age=31536000" }],
    },
  ];
}
